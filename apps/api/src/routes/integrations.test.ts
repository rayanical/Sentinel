import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { app as api } from "../index";
import type { ApiEnv } from "../types";
import { createIntegrationRoutes } from "./integrations";

describe("web integration connections", () => {
  test("checks status for the authenticated user without starting a connection", async () => {
    const calls: string[] = [];
    const app = new Hono<ApiEnv>();
    app.use("*", async (c, next) => {
      c.set("userId", "sentinel-user");
      await next();
    });
    app.route(
      "/",
      createIntegrationRoutes({
        status: async (userId, provider) => {
          calls.push(`${userId}:${provider}`);
          return { provider: "gmail", status: "connected" };
        },
        gmail: async () => {
          throw new Error("must not connect");
        },
      }),
    );
    const response = await app.request("/gmail/status");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      provider: "gmail",
      status: "connected",
    });
    expect(calls).toEqual(["sentinel-user:gmail"]);
  });
  test("requires authentication at the API boundary", async () => {
    const response = await api.request("/v1/integrations/gmail/connect", {
      method: "POST",
    });
    expect(response.status).toBe(401);
  });
  test("uses the authenticated user for connection and audit", async () => {
    const calls: string[] = [];
    const app = new Hono<ApiEnv>();
    app.use("*", async (c, next) => {
      c.set("userId", "sentinel-user");
      await next();
    });
    app.route(
      "/",
      createIntegrationRoutes({
        gmail: async (userId) => {
          calls.push(userId);
          return {
            provider: "gmail",
            status: "connection_required",
            connectUrl: "https://example.com/connect",
          };
        },
        audit: async (userId, provider, status) => {
          calls.push(`${userId}:${provider}:${status}`);
        },
      }),
    );
    const response = await app.request("/gmail/connect", {
      method: "POST",
      body: JSON.stringify({ userId: "other" }),
    });
    expect(response.status).toBe(200);
    expect(calls).toEqual([
      "sentinel-user",
      "sentinel-user:gmail:connection_required",
    ]);
  });
  test("does not expose provider errors", async () => {
    const app = new Hono<ApiEnv>();
    app.use("*", async (c, next) => {
      c.set("userId", "sentinel-user");
      await next();
    });
    app.route(
      "/",
      createIntegrationRoutes({
        gmail: async () => {
          throw new Error("secret provider detail");
        },
      }),
    );
    const response = await app.request("/gmail/connect", { method: "POST" });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("secret provider detail");
  });
});
