import type { MiddlewareHandler } from "hono";
import { createSupabaseAuthClient } from "../lib/supabase";
import type { ApiEnv } from "../types";

export const authMiddleware: MiddlewareHandler<ApiEnv> = async (c, next) => {
  const authorization = c.req.header("Authorization");
  const match = authorization?.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    return c.json({ error: "missing_bearer_token" }, 401);
  }

  const supabase = createSupabaseAuthClient();
  const { data, error } = await supabase.auth.getUser(match[1]);

  if (error || !data.user) {
    return c.json({ error: "invalid_bearer_token" }, 401);
  }

  c.set("userId", data.user.id);
  await next();
};
