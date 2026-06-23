import { telegramUpdateSchema } from "@sentinel/schemas";
import { Hono } from "hono";

export const telegramRoutes = new Hono().post("/", async (c) => {
  const update = telegramUpdateSchema.parse(await c.req.json());
  return c.json({ ok: true, updateId: update.update_id });
});
