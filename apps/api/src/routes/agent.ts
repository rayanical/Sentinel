import { agentEventSchema } from "@sentinel/schemas";
import { Hono } from "hono";

export const agentRoutes = new Hono().post("/events", async (c) => {
  const event = agentEventSchema.parse(await c.req.json());
  return c.json({ ok: true, event }, 202);
});
