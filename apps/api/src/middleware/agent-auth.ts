import { parseServerEnv } from "@sentinel/config";
import { verifyAgentToken } from "@sentinel/core";
import type { MiddlewareHandler } from "hono";
import type { ApiEnv } from "../types";

export const agentAuthMiddleware: MiddlewareHandler<ApiEnv> = async (
  c,
  next,
) => {
  const secret = parseServerEnv(process.env).SENTINEL_AGENT_AUTH_SECRET;
  const token = c.req.header("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!secret || !token) return c.json({ error: "unauthorized" }, 401);
  const claims = await verifyAgentToken(
    token,
    { audience: "sentinel-api", issuer: "sentinel-eve" },
    secret,
  );
  if (!claims) return c.json({ error: "unauthorized" }, 401);
  c.set("userId", claims.userId);
  await next();
};
