import { afterEach, describe, expect, test } from "bun:test";
import { signAgentToken } from "@sentinel/core";
import { createInternalCalendarRoutes } from "./internal-calendar";

const secret = "a-secure-test-secret-that-is-long-enough";
const original = process.env.SENTINEL_AGENT_AUTH_SECRET;
afterEach(() => {
  if (original === undefined) delete process.env.SENTINEL_AGENT_AUTH_SECRET;
  else process.env.SENTINEL_AGENT_AUTH_SECRET = original;
});

async function auth(userId: string) {
  return `Bearer ${await signAgentToken({ audience: "sentinel-api", issuer: "sentinel-eve", userId }, secret)}`;
}

function harness(options?: { connectError?: unknown; listError?: unknown }) {
  const logs: Record<string, unknown>[] = [];
  const calls: string[] = [];
  const app = createInternalCalendarRoutes({
    createSupabase: () =>
      ({
        from: () => ({
          insert: async (value: Record<string, unknown>) => {
            logs.push(value);
            return { error: null };
          },
        }),
      }) as never,
    connect: async (userId) => {
      calls.push(userId);
      if (options?.connectError) throw options.connectError;
      return {
        provider: "google_calendar",
        status: "connection_required",
        connectUrl: "https://private-connect.example",
      } as const;
    },
    list: async (userId) => {
      calls.push(userId);
      if (options?.listError) throw options.listError;
      return {
        provider: "google_calendar",
        status: "ok",
        queryTimezone: "America/Los_Angeles",
        events: [
          {
            id: "private-id",
            title: "Secret title",
            start: "2026-06-01",
            end: "2026-06-01",
            allDay: true,
            location: "Secret room",
            descriptionSnippet: "Secret description",
            attendeeCount: 0,
            hasMeetingLink: false,
          },
        ],
      } as const;
    },
  });
  return { app, logs, calls };
}

describe("internal calendar routes", () => {
  test("binds JWT user and sanitizes audits", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness();
    const response = await h.app.request("/events", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "eve-session",
      },
      body: JSON.stringify({
        dateRange: { from: "2026-06-01", to: "2026-06-02" },
      }),
    });
    expect(response.status).toBe(200);
    expect(h.calls).toEqual(["trusted-user"]);
    expect(h.logs[0]?.metadata).toMatchObject({
      operation: "list",
      status: "ok",
      count: 1,
      sessionId: "eve-session",
    });
    expect(JSON.stringify(h.logs)).not.toMatch(
      /2026-06|private-id|Secret title|Secret room|Secret description|private-connect/,
    );
  });

  test("never audits a returned connection URL", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness();
    const response = await h.app.request("/connect", {
      method: "POST",
      headers: {
        Authorization: await auth("user"),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "session",
      },
      body: "{}",
    });
    expect(response.status).toBe(200);
    expect(JSON.stringify(await response.json())).toContain("private-connect");
    expect(JSON.stringify(h.logs)).not.toContain("private-connect");
  });

  test("rejects invalid auth before provider or audit", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness();
    const response = await h.app.request("/events", {
      method: "POST",
      headers: {
        Authorization: "Bearer invalid",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(response.status).toBe(401);
    expect(h.calls).toHaveLength(0);
    expect(h.logs).toHaveLength(0);
  });

  test("rejects model-selected userId without changing JWT ownership", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness();
    const response = await h.app.request("/events", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        userId: "attacker-user",
        dateRange: { from: "2026-06-01", to: "2026-06-02" },
      }),
    });
    expect(response.status).toBe(400);
    expect(h.calls).toHaveLength(0);
    expect(h.logs[0]?.user_id).toBe("trusted-user");
    expect(JSON.stringify(h.logs)).not.toContain("attacker-user");
  });

  test("returns 400 and safely audits an invalid connect body", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness();
    const response = await h.app.request("/connect", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "connect-session",
      },
      body: JSON.stringify({ userId: "attacker-user" }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "calendar_connect_failed",
      message: "Calendar connection request is invalid",
    });
    expect(h.calls).toHaveLength(0);
    expect(h.logs[0]?.metadata).toMatchObject({
      operation: "connect",
      status: "failed",
      failure: "invalid_query",
      sessionId: "connect-session",
    });
    expect(JSON.stringify(h.logs)).not.toContain("attacker-user");
  });

  test("returns 429 and audits only broad provider failure metadata", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const providerError = Object.assign(
      new Error(
        "Provider failed for 2026-06-01 private-id Secret title Secret description https://private.example/join",
      ),
      {
        cause: {
          error: {
            code: "RATE_LIMITED",
            status: 429,
            event: {
              id: "private-id",
              title: "Secret title",
              description: "Secret description",
              url: "https://private.example/join",
            },
          },
        },
      },
    );
    const h = harness({ listError: providerError });
    const response = await h.app.request("/events", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "failure-session",
      },
      body: JSON.stringify({
        dateRange: { from: "2026-06-01", to: "2026-06-02" },
      }),
    });
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({
      error: "calendar_list_failed",
      message: "Google Calendar is temporarily unavailable",
    });
    expect(h.logs[0]?.metadata).toMatchObject({
      operation: "list",
      status: "failed",
      failure: "rate_limited",
      sessionId: "failure-session",
    });
    expect(JSON.stringify(h.logs)).not.toMatch(
      /2026-06|private-id|Secret title|Secret description|private\.example|Provider failed/,
    );
  });
});
