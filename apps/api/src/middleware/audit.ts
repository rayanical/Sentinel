import type { MiddlewareHandler } from "hono";

export const auditMiddleware: MiddlewareHandler = async (c, next) => {
  const startedAt = Date.now();
  await next();
  c.header("x-sentinel-duration-ms", String(Date.now() - startedAt));
};
