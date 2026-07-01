import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import {
  connectGoogleCalendar,
  listCalendarEvents,
} from "../agent/lib/calendar_helpers";

const auth = {
  authenticator: "jwt-hmac",
  issuer: "sentinel-api",
  principalType: "service",
  subject: "11111111-1111-4111-8111-111111111111",
};
const env = {
  SENTINEL_AGENT_AUTH_SECRET: "a-secure-test-secret-that-is-long-enough",
  SENTINEL_API_URL: "http://api.test",
};

describe("thin Google Calendar tools", () => {
  test("signs the trusted Eve user and forwards session id", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return Response.json({
        provider: "google_calendar",
        status: "connected",
      });
    }) as typeof fetch;
    await connectGoogleCalendar(auth, "session-private", {
      env,
      fetch: fetcher,
    });
    expect(calls[0]?.url).toBe("http://api.test/internal/calendar/connect");
    expect(new Headers(calls[0]?.init?.headers).get("X-Eve-Session-Id")).toBe(
      "session-private",
    );
    expect(
      new Headers(calls[0]?.init?.headers).get("Authorization"),
    ).toStartWith("Bearer ");
  });

  test("posts validated list input and parses projected output", async () => {
    let body = "";
    const output = await listCalendarEvents(
      {
        dateRange: {
          from: "2026-06-01T00:00:00Z",
          to: "2026-06-02T00:00:00+00:00",
        },
        maxResults: 1,
      },
      auth,
      "session",
      {
        env,
        fetch: (async (_url: string, init?: RequestInit) => {
          body = String(init?.body);
          return Response.json({
            provider: "google_calendar",
            status: "ok",
            queryTimezone: "America/Los_Angeles",
            events: [],
          });
        }) as typeof fetch,
      },
    );
    expect(JSON.parse(body).maxResults).toBe(1);
    expect(output.events).toEqual([]);
  });

  test("has no Composio import and exposes no Calendar writes", async () => {
    const helper = await readFile(
      new URL("../agent/lib/calendar_helpers.ts", import.meta.url),
      "utf8",
    );
    expect(helper).not.toMatch(/composio/i);
    const files = (
      await readdir(new URL("../agent/tools/", import.meta.url))
    ).filter((file) => file.includes("calendar"));
    expect(files.sort()).toEqual([
      "connect_google_calendar.ts",
      "list_calendar_events.ts",
    ]);
    expect(files.join(" ")).not.toMatch(/create|update|delete|invite|send/i);
  });
});
