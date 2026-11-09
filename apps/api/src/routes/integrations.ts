import { Hono } from "hono";
import { createSupabaseServiceClient } from "../lib/supabase";
import { connectGoogleCalendar } from "../services/calendar";
import { connectGmail } from "../services/gmail";
import { writeAuditLog } from "../services/plaid-items";
import type { ApiEnv } from "../types";

export function createIntegrationRoutes(
  dependencies: {
    gmail?: typeof connectGmail;
    calendar?: typeof connectGoogleCalendar;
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
  return new Hono<ApiEnv>().post("/:provider/connect", async (c) => {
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
      return c.json({ message: "Connection is temporarily unavailable." }, 503);
    }
  });
}

export const integrationRoutes = createIntegrationRoutes();
