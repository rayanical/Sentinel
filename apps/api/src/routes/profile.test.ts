import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { ApiEnv } from "../types";
import { createProfileRoutes } from "./profile";

function harness(timezone: string | null = null) {
  const writes: Array<Record<string, unknown>> = [];
  const app = new Hono<ApiEnv>();
  app.use("*", async (c, next) => {
    c.set("userId", "trusted-user");
    await next();
  });
  app.route(
    "/",
    createProfileRoutes({
      createSupabase: () =>
        ({
          from(table: string) {
            if (table === "profiles") {
              return {
                select: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: { timezone },
                      error: null,
                    }),
                  }),
                }),
                upsert: async (value: Record<string, unknown>) => {
                  writes.push(value);
                  return { error: null };
                },
              };
            }
            return {
              insert: async (value: Record<string, unknown>) => {
                writes.push(value);
                return { error: null };
              },
            };
          },
        }) as never,
    }),
  );
  return { app, writes };
}

describe("profile timezone routes", () => {
  test("returns the authenticated user's configured timezone", async () => {
    const { app } = harness("America/Los_Angeles");
    const response = await app.request("/");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      timezone: "America/Los_Angeles",
    });
  });

  test("binds updates to the authenticated user and sanitizes audit", async () => {
    const { app, writes } = harness();
    const response = await app.request("/", {
      body: JSON.stringify({ timezone: "America/Los_Angeles" }),
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    });
    expect(response.status).toBe(200);
    expect(writes[0]).toEqual({
      id: "trusted-user",
      timezone: "America/Los_Angeles",
    });
    expect(writes[1]).toMatchObject({
      action: "profile.timezone.updated",
      user_id: "trusted-user",
      metadata: { configured: true },
    });
    expect(JSON.stringify(writes[1])).not.toContain("America/Los_Angeles");
  });

  test("rejects invalid and model-selected profile fields", async () => {
    const { app, writes } = harness();
    const response = await app.request("/", {
      body: JSON.stringify({ timezone: "PDT", userId: "attacker" }),
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    });
    expect(response.status).toBe(400);
    expect(writes).toHaveLength(0);
  });
});
