import { Hono } from "hono";
import { z } from "zod";
import {
  DemoFixtureTimesError,
  getDemoFixtureTimes,
} from "../services/demo-fixture-times";
import { DemoResetError, resetDemoSimulator } from "../services/demo-reset";
import {
  createDemoTransaction,
  DemoTransactionError,
} from "../services/demo-transactions";
import type { ApiEnv } from "../types";

const requestSchema = z
  .object({
    merchant: z.string().trim().min(1).max(100),
    amount: z
      .number()
      .positive()
      .max(1000000)
      .refine(
        (amount) =>
          Number.isSafeInteger(Math.round(amount * 100)) &&
          Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-7,
        "Amount must have at most two decimal places",
      ),
    currency: z.string().regex(/^[A-Z]{3}$/),
    authorizedAt: z.iso.datetime({ offset: true }).optional(),
    city: z.string().trim().min(1).max(100).optional(),
    region: z.string().trim().min(1).max(100).optional(),
    country: z.string().trim().length(2).toUpperCase().optional(),
    paymentChannel: z.enum(["in store", "online", "other"]).optional(),
    merchantWebsite: z
      .url()
      .refine((value) => {
        const url = new URL(value);
        return url.protocol === "https:" && !url.username && !url.password;
      })
      .optional(),
  })
  .strict();

export function makeDemoTransactionRoutes(
  create: typeof createDemoTransaction = createDemoTransaction,
  reset: typeof resetDemoSimulator = resetDemoSimulator,
  fixtureTimes: typeof getDemoFixtureTimes = getDemoFixtureTimes,
) {
  return new Hono<ApiEnv>()
    .post("/:installationId/demo-fixture-times", async (c) => {
      const secret = c.req
        .header("authorization")
        ?.match(/^Bearer\s+(.+)$/i)?.[1];
      if (!secret) return c.json({ error: "missing_installation_secret" }, 401);
      try {
        const times = await fixtureTimes({
          installationId: c.req.param("installationId"),
          secret,
        });
        return c.json({ ok: true, times });
      } catch (error) {
        if (error instanceof DemoFixtureTimesError) {
          if (error.kind === "unavailable")
            return c.json({ error: "demo_unavailable" }, 404);
          return c.json({ error: "wallet_unauthorized" }, 401);
        }
        return c.json({ error: "demo_fixture_times_failed" }, 502);
      }
    })
    .post("/:installationId/demo-transactions", async (c) => {
      const secret = c.req
        .header("authorization")
        ?.match(/^Bearer\s+(.+)$/i)?.[1];
      if (!secret) return c.json({ error: "missing_installation_secret" }, 401);
      const parsed = requestSchema.safeParse(
        await c.req.json().catch(() => null),
      );
      if (!parsed.success)
        return c.json({ error: "invalid_demo_transaction" }, 400);
      try {
        const status = await create({
          ...parsed.data,
          installationId: c.req.param("installationId"),
          secret,
        });
        return c.json({ ok: true, source: "plaid_sandbox", status }, 202);
      } catch (error) {
        if (error instanceof DemoTransactionError) {
          if (error.kind === "unavailable")
            return c.json({ error: "demo_unavailable" }, 404);
          if (error.kind === "unauthorized")
            return c.json({ error: "wallet_unauthorized" }, 401);
          return c.json({ error: "no_initialized_plaid_item" }, 409);
        }
        return c.json({ error: "demo_transaction_failed" }, 502);
      }
    })
    .post("/:installationId/demo-reset", async (c) => {
      const secret = c.req
        .header("authorization")
        ?.match(/^Bearer\s+(.+)$/i)?.[1];
      if (!secret) return c.json({ error: "missing_installation_secret" }, 401);
      try {
        return c.json({
          ok: true,
          ...(await reset({
            installationId: c.req.param("installationId"),
            secret,
          })),
        });
      } catch (error) {
        if (error instanceof DemoResetError) {
          if (error.kind === "unavailable")
            return c.json({ error: "demo_reset_unavailable" }, 404);
          if (error.kind === "unauthorized")
            return c.json({ error: "wallet_unauthorized" }, 401);
          if (error.kind === "busy")
            return c.json({ error: "demo_reset_busy" }, 409);
          return c.json({ error: "demo_reset_mixed_batch" }, 409);
        }
        return c.json({ error: "demo_reset_failed" }, 502);
      }
    });
}

export const demoTransactionRoutes = makeDemoTransactionRoutes();
