import {
  profileSettingsSchema,
  updateProfileSettingsSchema,
} from "@sentinel/schemas";
import { Hono } from "hono";
import { createSupabaseServiceClient } from "../lib/supabase";
import type { ApiEnv } from "../types";

export function createProfileRoutes(dependencies?: {
  createSupabase?: typeof createSupabaseServiceClient;
}) {
  const createSupabase =
    dependencies?.createSupabase ?? createSupabaseServiceClient;

  return new Hono<ApiEnv>()
    .get("/", async (c) => {
      const userId = c.get("userId");
      const supabase = createSupabase();
      const { data, error } = await supabase
        .from("profiles")
        .select("timezone")
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      return c.json(
        profileSettingsSchema.parse({ timezone: data?.timezone ?? null }),
      );
    })
    .patch("/", async (c) => {
      const userId = c.get("userId");
      const parsed = updateProfileSettingsSchema.safeParse(await c.req.json());
      if (!parsed.success)
        return c.json(
          {
            error: "invalid_profile_settings",
            message: "Timezone must be a valid IANA timezone",
          },
          400,
        );
      const input = parsed.data;
      const supabase = createSupabase();
      const { error } = await supabase
        .from("profiles")
        .upsert({ id: userId, timezone: input.timezone }, { onConflict: "id" });
      if (error) throw error;
      const { error: auditError } = await supabase.from("audit_logs").insert({
        action: "profile.timezone.updated",
        entity_type: "profile",
        metadata: { configured: true },
        user_id: userId,
      });
      if (auditError) throw auditError;
      return c.json(profileSettingsSchema.parse(input));
    });
}

export const profileRoutes = createProfileRoutes();
