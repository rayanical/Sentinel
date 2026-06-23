import { userContextSchema } from "@sentinel/schemas";
import { Hono } from "hono";

export const userContextRoutes = new Hono().get("/", (c) => {
  return c.json({
    ok: true,
    context: userContextSchema.parse({
      userId: "local-dev",
      homeCity: "Chicago",
      currentCity: "Chicago",
      memory: [],
    }),
  });
});
