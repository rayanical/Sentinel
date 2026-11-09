import { parseServerEnv } from "@sentinel/config";
import { Hono } from "hono";
import { createSupabaseServiceClient } from "../lib/supabase";
import {
  connectGoogleCalendar,
  createComposioCalendarClient,
} from "../services/calendar";
import { connectGmail, createComposioGmailClient } from "../services/gmail";
import { writeAuditLog } from "../services/plaid-items";
import type { ApiEnv } from "../types";

async function integrationStatus(
  userId: string,
  provider: "gmail" | "calendar",
) {
  const env = parseServerEnv(process.env);
  const authConfigId =
    provider === "gmail"
      ? env.COMPOSIO_GMAIL_AUTH_CONFIG_ID
      : env.COMPOSIO_GOOGLE_CALENDAR_AUTH_CONFIG_ID;
  const name = provider === "gmail" ? "gmail" : "google_calendar";
  if (!env.COMPOSIO_API_KEY || !authConfigId) {
    return { provider: name, status: "not_configured" };
  }
  const client =
    provider === "gmail"
      ? createComposioGmailClient(env.COMPOSIO_API_KEY)
      : createComposioCalendarClient(env.COMPOSIO_API_KEY);
  const connected = await client.findActiveConnection({
    authConfigId,
    userId: `sentinel:${userId}`,
  });
  return {
    provider: name,
    status: connected ? "connected" : "connection_required",
  };
}

export function createIntegrationRoutes(
  dependencies: {
    gmail?: typeof connectGmail;
    calendar?: typeof connectGoogleCalendar;
    status?: typeof integrationStatus;
    audit?: (userId: string, provider: string, status: string) => Promise<void>;
  } = {},
) {
  const audit =
    dependencies.audit ??
    (async (userId, provider, status) => {
      await writeAuditLog(createSupabaseServiceClient(), {
        action: "integration.connect.started",
        entity_type: provider,
        user_id: userId,
        metadata: { status },
      });
    });
  return new Hono<ApiEnv>()
    .get("/:provider/status", async (c) => {
      const provider = c.req.param("provider");
      if (provider !== "gmail" && provider !== "calendar") {
        return c.json({ message: "Integration not found." }, 404);
      }
      try {
        return c.json(
          await (dependencies.status ?? integrationStatus)(
            c.get("userId"),
            provider,
          ),
        );
      } catch {
        return c.json(
          { message: "Connection status is temporarily unavailable." },
          503,
        );
      }
    })
    .post("/:provider/connect", async (c) => {
      const provider = c.req.param("provider");
      if (provider !== "gmail" && provider !== "calendar") {
        return c.json({ message: "Integration not found." }, 404);
      }
      try {
        const userId = c.get("userId");
        const result =
          provider === "gmail"
            ? await (dependencies.gmail ?? connectGmail)(userId)
            : await (dependencies.calendar ?? connectGoogleCalendar)(userId);
        await audit(userId, provider, result.status);
        return c.json(result);
      } catch {
        return c.json(
          { message: "Connection is temporarily unavailable." },
          503,
        );
      }
    });
}

export const integrationRoutes = createIntegrationRoutes();
