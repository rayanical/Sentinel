import { describe, expect, test } from "bun:test";
import { listCalendarEventsInputSchema } from "@sentinel/schemas";
import {
  classifyCalendarError,
  composioConnectionFilters,
  isActiveGoogleCalendarAccount,
  projectCalendarEvent,
  projectCalendarResponse,
  resolveCalendarDateRange,
} from "./calendar";

describe("calendar validation", () => {
  test.each([
    ["2026-02-30", "2026-03-01"],
    ["2026-06-02", "2026-06-01"],
    ["2026-01-01", "2026-04-02"],
    ["2026-06-01T10:00:00", "2026-06-02T10:00:00Z"],
  ])("rejects invalid range %s to %s", (from, to) => {
    expect(
      listCalendarEventsInputSchema.safeParse({ dateRange: { from, to } })
        .success,
    ).toBe(false);
  });

  test("accepts Z, offsets, and a 90-day boundary", () => {
    expect(
      listCalendarEventsInputSchema.safeParse({
        dateRange: {
          from: "2026-01-01T00:00:00Z",
          to: "2026-04-01T01:00:00+01:00",
        },
        maxResults: 25,
      }).success,
    ).toBe(true);
  });

  test("accepts server-owned relative date presets", () => {
    expect(
      listCalendarEventsInputSchema.safeParse({
        dateRange: { preset: "today" },
      }).success,
    ).toBe(true);
  });

  test("resolves today from the profile timezone, not UTC", () => {
    expect(
      resolveCalendarDateRange(
        { preset: "today" },
        "America/Los_Angeles",
        new Date("2026-07-01T00:30:00Z"),
      ),
    ).toEqual({
      timeMin: "2026-06-30T07:00:00.000Z",
      timeMax: "2026-07-01T07:00:00.000Z",
    });
  });

  test("treats explicit date-only upper bounds as inclusive local days", () => {
    expect(
      resolveCalendarDateRange(
        { from: "2026-06-30", to: "2026-06-30" },
        "America/Los_Angeles",
      ),
    ).toEqual({
      timeMin: "2026-06-30T07:00:00.000Z",
      timeMax: "2026-07-01T07:00:00.000Z",
    });
  });
});

describe("calendar projection", () => {
  test("projects privacy-safe evidence and detects meeting data before truncation", () => {
    const event = projectCalendarEvent({
      id: "event-1",
      summary: "Planning",
      start: { dateTime: "2026-06-01T09:00:00Z", timeZone: "UTC" },
      end: { dateTime: "2026-06-01T10:00:00Z" },
      description: `${"x".repeat(600)} person@example.com https://zoom.us/j/secret`,
      location: "Room 2 organizer@example.com https://private.example/join",
      htmlLink: "https://calendar.google.com/private",
      attendees: [
        { email: "self@example.com", self: true, responseStatus: "accepted" },
        { email: "other@example.com" },
      ],
      providerPayload: { secret: true },
    });
    expect(event).toMatchObject({
      id: "event-1",
      attendeeCount: 2,
      selfResponseStatus: "accepted",
      hasMeetingLink: true,
      meetingProvider: "zoom",
      timezone: "UTC",
    });
    expect(event?.descriptionSnippet?.length).toBeLessThanOrEqual(500);
    expect(JSON.stringify(event)).not.toMatch(
      /@|https?:|htmlLink|providerPayload|secret/,
    );
  });

  test.each([
    ["https://meet.google.com/abc", "google_meet"],
    ["https://zoom.us/j/1", "zoom"],
    ["https://teams.microsoft.com/l/meetup", "teams"],
    ["https://whereby.com/room", "other"],
  ] as const)("detects %s", (description, provider) => {
    expect(
      projectCalendarEvent({
        start: { dateTime: "2026-06-01T00:00:00Z" },
        description,
      })?.meetingProvider,
    ).toBe(provider);
  });

  test("normalizes all-day exclusive end and supports missing end", () => {
    expect(
      projectCalendarEvent({
        start: { date: "2026-06-01" },
        end: { date: "2026-06-02" },
      }),
    ).toMatchObject({ start: "2026-06-01", end: "2026-06-01", allDay: true });
    expect(
      projectCalendarEvent({
        start: { dateTime: "2026-06-01T09:00:00-07:00" },
        status: "cancelled",
        recurringEventId: "series",
      }),
    ).toMatchObject({
      end: "2026-06-01T09:00:00-07:00",
      status: "cancelled",
      allDay: false,
    });
  });

  test("does not expose provider pagination", () => {
    const output = projectCalendarResponse(
      {
        data: {
          items: [{ start: { date: "2026-06-01" } }],
          nextPageToken: "private",
        },
      },
      10,
      "America/Los_Angeles",
    );
    expect(JSON.stringify(output)).not.toContain("private");
  });
});

describe("calendar provider error classifier", () => {
  test.each([
    [{ data: { status: "AUTH_REQUIRED" } }, "not_connected"],
    [{ code: "CONNECTED_ACCOUNT_NOT_FOUND" }, "not_connected"],
    [{ name: "MULTIPLE_CONNECTED_ACCOUNTS" }, "already_connected"],
    [
      {
        name: "ComposioToolExecutionError",
        cause: {
          error: {
            error: {
              name: "ComposioToolNotFoundError",
              code: "COMPOSIO_TOOL_NOT_FOUND",
              status: 404,
            },
          },
        },
      },
      "tool_missing",
    ],
    [
      {
        name: "ComposioToolExecutionError",
        cause: {
          error: {
            error: {
              slug: "CONNECTED_ACCOUNT_NOT_FOUND",
              code: "AUTH_REQUIRED",
              status: 401,
            },
          },
        },
      },
      "not_connected",
    ],
    [{ status: 404 }, "temporary_failure"],
    [{ response: { status: 429 } }, "rate_limited"],
    [{ status: 401 }, "temporary_failure"],
  ] as const)("classifies structured error", (error, expected) => {
    expect(classifyCalendarError(error)).toBe(expected);
  });

  test("handles cyclic provider errors within bounded traversal", () => {
    const error: Record<string, unknown> = { name: "ProviderError" };
    error.cause = error;
    expect(classifyCalendarError(error)).toBe("temporary_failure");
  });

  test("follows a non-enumerable native Error cause", () => {
    const cause = new Error("provider detail");
    Object.assign(cause, { code: "CONNECTED_ACCOUNT_NOT_FOUND" });
    const error = new Error("execution failed", { cause });
    expect(classifyCalendarError(error)).toBe("not_connected");
  });
});

describe("Composio connected account matching", () => {
  const activeCalendar = {
    id: "ca_calendar",
    status: "ACTIVE",
    authConfig: { id: "ac_calendar", authScheme: "OAUTH2" },
    toolkit: { slug: "googlecalendar", name: "Google Calendar" },
  };

  test("uses supported provider filters", () => {
    expect(
      composioConnectionFilters({
        authConfigId: "ac_calendar",
        userId: "sentinel:user-1",
      }),
    ).toEqual({
      authConfigIds: ["ac_calendar"],
      toolkitSlugs: ["googlecalendar"],
      userIds: ["sentinel:user-1"],
    });
  });

  test("matches the real nested Composio response shape only", () => {
    expect(isActiveGoogleCalendarAccount(activeCalendar, "ac_calendar")).toBe(
      true,
    );
    expect(
      isActiveGoogleCalendarAccount(
        { ...activeCalendar, toolkit: { slug: "gmail" } },
        "ac_calendar",
      ),
    ).toBe(false);
    expect(
      isActiveGoogleCalendarAccount(
        { ...activeCalendar, authConfig: { id: "ac_other" } },
        "ac_calendar",
      ),
    ).toBe(false);
    expect(
      isActiveGoogleCalendarAccount(
        { ...activeCalendar, status: "EXPIRED" },
        "ac_calendar",
      ),
    ).toBe(false);
    expect(
      isActiveGoogleCalendarAccount(
        { status: "ACTIVE", authConfigId: "ac_calendar" },
        "ac_calendar",
      ),
    ).toBe(false);
  });
});
