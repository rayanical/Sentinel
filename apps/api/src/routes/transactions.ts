import { zValidator } from "@hono/zod-validator";
import { transactionCreateSchema } from "@sentinel/schemas";
import { Hono } from "hono";

export const transactionRoutes = new Hono().post(
  "/",
  zValidator("json", transactionCreateSchema),
  (c) => {
    const transaction = c.req.valid("json");
    return c.json({ ok: true, transaction }, 202);
  },
);
