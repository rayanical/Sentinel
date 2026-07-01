import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import {
  buildCalendarListArguments,
  connectGoogleCalendar,
  listCalendarEvents,
  listCalendarEventsInputSchema,
  sanitizeCalendarEventsResponse,
} from "../agent/lib/calendar_helpers";

const auth = {
  authenticator: "jwt-hmac",
  issuer: "sentinel-api",
  principalType: "service",
  subject: "11111111-1111-4111-8111-111111111111",
};

const env = {
  COMPOSIO_API_KEY: "test-key",
  COMPOSIO_GOOGLE_CALENDAR_AUTH_CONFIG_ID: "ac_test",
  COMPOSIO_GOOGLE_CALENDAR_CALLBACK_URL: "https://example.com/callback",
  COMPOSIO_GOOGLE_CALENDAR_LIST_EVENTS_ACTION: "GOOGLECALENDAR_EVENTS_LIST",
};

describe("Google Calendar auth and connection", () => {
  test("requires authenticated Eve session auth", async () => {
    await expect(
      connectGoogleCalendar(null, {
        client: {
          connect: async () => ({ redirectUrl: "https://example.com" }),
          listEvents: async () => ({}),
        },
        env,
      }),
    ).rejects.toThrow("authenticated user");
  });

  test("derives Composio user from Sentinel auth and returns only safe connection fields", async () => {
    let received: unknown;
    const output = await connectGoogleCalendar(auth, {
      client: {
        async connect(input) {
          received = input;
          return {
            id: "conn_123",
            redirectUrl: "https://composio.example/connect",
            status: "INITIALIZING",
          };
        },
        listEvents: async () => ({}),
      },
      env,
    });

    expect(received).toEqual({
      authConfigId: "ac_test",
      callbackUrl: "https://example.com/callback",
      userId: "sentinel:11111111-1111-4111-8111-111111111111",
    });
    expect(output).toEqual({
      provider: "google_calendar",
      status: "connection_required",
      connectUrl: "https://composio.example/connect",
      connectionId: "conn_123",
    });
    expect(JSON.stringify(output)).not.toContain("test-key");
  });

  test("treats an existing active connection as connected", async () => {
    await expect(
      connectGoogleCalendar(auth, {
        client: {
          connect: async () => {
            throw new Error("Multiple connected accounts found");
          },
          listEvents: async () => ({}),
        },
        env,
      }),
    ).resolves.toEqual({
      provider: "google_calendar",
      status: "connected",
    });
  });
});

describe("Google Calendar event listing", () => {
  test("caps maxResults through schema validation and builds bounded Composio args", () => {
    expect(
      listCalendarEventsInputSchema.safeParse({
        dateRange: { from: "2026-06-01", to: "2026-06-30" },
        maxResults: 26,
      }).success,
    ).toBe(false);

    expect(
      buildCalendarListArguments({
        dateRange: {
          from: "2026-06-01T00:00:00Z",
          to: "2026-06-30T23:59:59Z",
        },
        maxResults: 10,
      }),
    ).toEqual({
      calendarId: "primary",
      maxResults: 10,
      orderBy: "startTime",
      singleEvents: true,
      timeMax: "2026-06-30T23:59:59Z",
      timeMin: "2026-06-01T00:00:00Z",
    });
  });

  test("rejects vague calendar date ranges", () => {
    expect(
      listCalendarEventsInputSchema.safeParse({
        dateRange: { from: "next monday", to: "tomorrow" },
      }).success,
    ).toBe(false);
  });

  test("sanitizes provider payload to bounded event fields", () => {
    const output = sanitizeCalendarEventsResponse(
      {
        data: {
          items: [
            {
              attendees: [
                {
                  displayName: "Rayan",
                  email: "rayan@example.com",
                  responseStatus: "accepted",
                  self: true,
                },
                { email: "not-an-email", displayName: "No Email" },
              ],
              description: "secret notes",
              end: { dateTime: "2026-06-02T11:00:00-07:00" },
              htmlLink: "https://calendar.google.com/event?eid=1",
              id: "evt_1",
              location: "SFO",
              start: {
                dateTime: "2026-06-02T10:00:00-07:00",
                timeZone: "America/Los_Angeles",
              },
              status: "confirmed",
              summary: "Flight to Chicago",
            },
          ],
          nextPageToken: "next",
        },
      },
      10,
    );

    expect(output.events).toEqual([
      {
        id: "evt_1",
        title: "Flight to Chicago",
        description: "secret notes",
        start: "2026-06-02T10:00:00-07:00",
        end: "2026-06-02T11:00:00-07:00",
        timezone: "America/Los_Angeles",
        status: "confirmed",
        location: "SFO",
        attendees: [
          {
            name: "Rayan",
            email: "rayan@example.com",
            responseStatus: "accepted",
            self: true,
          },
          {
            name: "No Email",
          },
        ],
        htmlLink: "https://calendar.google.com/event?eid=1",
      },
    ]);
    expect(JSON.stringify(output)).not.toContain("not-an-email");
  });

  test("returns not_connected when Composio reports missing connected account", async () => {
    const output = await listCalendarEvents(
      { dateRange: { from: "2026-06-01", to: "2026-06-02" } },
      auth,
      {
        client: {
          connect: async () => ({}),
          listEvents: async () => {
            throw new Error("Connected account not found");
          },
        },
        env,
      },
    );

    expect(output).toEqual({
      provider: "google_calendar",
      status: "not_connected",
      events: [],
    });
  });

  test("returns not_connected when Composio nests auth errors in payload fields", async () => {
    const output = await listCalendarEvents(
      { dateRange: { from: "2026-06-01", to: "2026-06-02" } },
      auth,
      {
        client: {
          connect: async () => ({}),
          listEvents: async () => {
            const error = new Error("Tool execution failed") as Error & {
              data: unknown;
            };
            error.data = { status: "AUTH_REQUIRED" };
            throw error;
          },
        },
        env,
      },
    );

    expect(output).toEqual({
      provider: "google_calendar",
      status: "not_connected",
      events: [],
    });
  });

  test("does not misreport a missing Composio tool as a missing connection", async () => {
    await expect(
      listCalendarEvents(
        {
          dateRange: { from: "2026-06-01", to: "2026-06-30" },
          maxResults: 10,
        },
        auth,
        {
          client: {
            connect: async () => ({}),
            listEvents: async () => {
              throw new Error("Tool GOOGLECALENDAR_EVENTS_LIST not found");
            },
          },
          env,
        },
      ),
    ).rejects.toThrow("temporarily unavailable");
  });

  test("exposes no calendar write action tool files", async () => {
    const files = await readdir(new URL("../agent/tools/", import.meta.url));
    const calendarToolFiles = files.filter((file) => file.includes("calendar"));

    expect(calendarToolFiles.sort()).toEqual([
      "connect_google_calendar.ts",
      "list_calendar_events.ts",
    ]);
    expect(calendarToolFiles.join(" ")).not.toMatch(
      /create|update|delete|invite|send/i,
    );
  });
});
