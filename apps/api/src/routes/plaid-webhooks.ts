import { timingSafeEqual } from "node:crypto";
import { parseServerEnv } from "@sentinel/config";
import { Hono } from "hono";
import { z } from "zod";
import {
  PlaidWebhookVerificationError,
  verifyPlaidWebhook,
} from "../lib/plaid-webhook-verification";
import { drainInvestigationReminders } from "../services/investigation-reminders";
import {
  drainPlaidBaselineSyncs,
  PlaidSyncBusyError,
} from "../services/plaid-transaction-sync";
import {
  drainPlaidWebhookEvents,
  persistPlaidWebhookEvent,
  processPlaidWebhookEvent,
} from "../services/plaid-webhooks";
import { drainProactiveInvestigations } from "../services/proactive-investigations";
import type { ApiEnv } from "../types";

const plaidWebhookSchema = z
  .object({
    item_id: z.string().min(1).optional(),
    webhook_code: z.string().min(1),
    webhook_type: z.string().min(1),
  })
  .passthrough();

export const plaidWebhookRoutes = new Hono<ApiEnv>().post("/", async (c) => {
  const rawBody = new Uint8Array(await c.req.raw.arrayBuffer());

  try {
    const verification = await verifyPlaidWebhook({
      rawBody,
      token: c.req.header("plaid-verification"),
    });
    const parsed = plaidWebhookSchema.safeParse(
      JSON.parse(new TextDecoder().decode(rawBody)),
    );

    if (!parsed.success) {
      return c.json({ error: "invalid_webhook_payload", ok: false }, 400);
    }

    const persisted = await persistPlaidWebhookEvent({
      bodySha256: verification.bodySha256,
      eventKey: verification.eventKey,
      payload: parsed.data,
    });

    if (!persisted.duplicate) {
      queueMicrotask(() => {
        void processPlaidWebhookEvent(persisted.event.id)
          .then(() => drainProactiveInvestigations())
          .catch((error) => {
            if (error instanceof PlaidSyncBusyError) return;
            console.error("Plaid webhook background processing failed", {
              error,
              eventId: persisted.event.id,
            });
          });
      });
    }

    return c.json(
      {
        duplicate: persisted.duplicate,
        eventId: persisted.event.id,
        ok: true,
        status: persisted.event.status,
      },
      persisted.duplicate ? 200 : 202,
    );
  } catch (error) {
    if (error instanceof PlaidWebhookVerificationError) {
      console.warn("Rejected Plaid webhook", { code: error.code });
      return c.json({ error: error.code, ok: false }, 401);
    }

    if (error instanceof SyntaxError) {
      return c.json({ error: "invalid_json", ok: false }, 400);
    }

    throw error;
  }
});

export const plaidWebhookProcessorRoutes = new Hono<ApiEnv>().post(
  "/",
  async (c) => {
    const configuredToken = parseServerEnv(
      process.env,
    ).PLAID_WEBHOOK_PROCESSOR_TOKEN;
    const authorization = c.req.header("authorization");
    const providedToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : null;

    if (
      !configuredToken ||
      !providedToken ||
      !safeStringEqual(configuredToken, providedToken)
    ) {
      return c.json({ error: "unauthorized", ok: false }, 401);
    }

    const results = await drainPlaidWebhookEvents();
    const baselineResults = await drainPlaidBaselineSyncs();
    const proactiveResults = await drainProactiveInvestigations();
    const reminderResults = await drainInvestigationReminders();

    return c.json({
      ok: true,
      baselineResults,
      proactiveResults,
      reminderResults,
      results,
    });
  },
);

function safeStringEqual(expected: string, actual: string) {
  const expectedBytes = Buffer.from(expected);
  const actualBytes = Buffer.from(actual);

  return (
    expectedBytes.length === actualBytes.length &&
    timingSafeEqual(expectedBytes, actualBytes)
  );
}
