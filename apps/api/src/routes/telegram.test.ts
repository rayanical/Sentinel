import { afterEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { ApiEnv } from "../types";
import { telegramApiRoutes } from "./telegram";

const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of [
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "TELEGRAM_BOT_TOKEN",
  ]) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

function appFor(userId: string) {
  const app = new Hono<ApiEnv>();
  app.use("*", async (c, next) => {
    c.set("userId", userId);
    await next();
  });
  app.route("/", telegramApiRoutes);
  return app;
}

function configure() {
  process.env.SUPABASE_URL = "https://supabase.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  process.env.TELEGRAM_BOT_TOKEN = "secret-token";
}

function storedProfile() {
  return Response.json([
    {
      first_name: "Old",
      last_name: null,
      username: null,
      linked_at: "2026-01-01T00:00:00Z",
      telegram_chat_id: 42,
    },
  ]);
}

describe("Telegram status", () => {
  test("refreshes the linked profile and caches the provider lookup", async () => {
    configure();
    let telegramCalls = 0;
    globalThis.fetch = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes("api.telegram.org")) {
          telegramCalls++;
          expect(JSON.parse(String(init?.body))).toEqual({ chat_id: 42 });
          return Response.json({
            ok: true,
            result: { id: 42, type: "private", first_name: "New" },
          });
        }
        return storedProfile();
      },
      { preconnect: originalFetch.preconnect },
    );
    const app = appFor("profile-cache-test");
    const response = await app.request("/status");
    expect(await response.json()).toMatchObject({
      connected: true,
      firstName: "New",
    });
    const cached = await app.request("/status");
    expect(await cached.text()).not.toContain("secret-token");
    expect(telegramCalls).toBe(1);
  });

  test("returns stored profile when Telegram fails", async () => {
    configure();
    globalThis.fetch = Object.assign(
      async (input: RequestInfo | URL) =>
        String(input).includes("api.telegram.org")
          ? new Response("error", { status: 503 })
          : storedProfile(),
      { preconnect: originalFetch.preconnect },
    );
    const response = await appFor("profile-fallback-test").request("/status");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      connected: true,
      firstName: "Old",
    });
  });
});
