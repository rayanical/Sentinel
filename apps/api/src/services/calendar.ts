import { parseServerEnv } from "@sentinel/config";
import {
  type CalendarEvent,
  connectGoogleCalendarOutputSchema,
  type ListCalendarEventsInput,
  listCalendarEventsInputSchema,
  listCalendarEventsOutputSchema,
} from "@sentinel/schemas";
import { createSupabaseServiceClient } from "../lib/supabase";
import {
  formatDateInTimezone,
  getUserTimezone,
  localMidnightIso,
  shiftDate,
  startOfWeek,
} from "./user-timezone";

const URL = /(?:https?:\/\/|www\.)\S+/gi;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const TOOLKIT = "googlecalendar";

export type CalendarFailure =
  | "not_connected"
  | "already_connected"
  | "tool_missing"
  | "rate_limited"
  | "temporary_failure";

export interface CalendarProviderClient {
  findActiveConnection(input: {
    authConfigId: string;
    userId: string;
  }): Promise<boolean>;
  connect(input: {
    authConfigId: string;
    callbackUrl?: string;
    userId: string;
  }): Promise<{ redirectUrl?: string | null }>;
  listEvents(input: {
    actionSlug: string;
    arguments: Record<string, unknown>;
    userId: string;
  }): Promise<unknown>;
}

type RuntimeEnv = Record<string, string | undefined>;
const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

function clean(value: unknown, max = 500) {
  if (typeof value !== "string") return undefined;
  const text = value
    .replace(URL, "")
    .replace(EMAIL, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return undefined;
  return text.length <= max ? text : `${text.slice(0, max - 3).trimEnd()}...`;
}

function stringAt(value: unknown, keys: string[]) {
  const source = record(value);
  if (!source) return undefined;
  for (const key of keys) {
    const candidate = source[key];
    if (typeof candidate === "string" && candidate.trim())
      return candidate.trim();
  }
}

function eventDate(value: unknown) {
  if (typeof value === "string")
    return { value: value.trim(), allDay: /^\d{4}-\d{2}-\d{2}$/.test(value) };
  return {
    value: stringAt(value, ["dateTime", "datetime", "date", "time"]),
    allDay:
      Boolean(stringAt(value, ["date"])) &&
      !stringAt(value, ["dateTime", "datetime"]),
  };
}

function previousDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function meetingMetadata(event: Record<string, unknown>) {
  const conferenceValue = event.conferenceData ?? event.conference_data;
  const conference = JSON.stringify(conferenceValue ?? "");
  const haystack = [
    conference,
    event.hangoutLink,
    event.description,
    event.location,
  ]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toLowerCase();
  const hasLink = conferenceValue != null || /https?:\/\/|www\./.test(haystack);
  if (!hasLink) return { hasMeetingLink: false as const };
  const meetingProvider: "google_meet" | "zoom" | "teams" | "other" =
    /meet\.google\.com|hangouts\.google|google meet/.test(haystack)
      ? "google_meet"
      : /zoom\.us|zoom meeting/.test(haystack)
        ? "zoom"
        : /teams\.microsoft|teams\.live|microsoft teams/.test(haystack)
          ? "teams"
          : "other";
  return { hasMeetingLink: true as const, meetingProvider };
}

export function projectCalendarEvent(value: unknown): CalendarEvent | null {
  const source = record(value);
  if (!source) return null;
  const start = eventDate(
    source.start ?? source.startTime ?? source.start_time,
  );
  const rawEnd = eventDate(source.end ?? source.endTime ?? source.end_time);
  if (!start.value) return null;
  const allDay = start.allDay;
  const end = rawEnd.value
    ? allDay && rawEnd.allDay
      ? previousDate(rawEnd.value)
      : rawEnd.value
    : start.value;
  const attendees = Array.isArray(source.attendees) ? source.attendees : [];
  const self = attendees
    .map(record)
    .find((attendee) => attendee?.self === true);
  return {
    id: clean(source.id ?? source.eventId ?? source.event_id, 240),
    title: clean(source.summary ?? source.title ?? source.name, 500),
    start: start.value,
    end,
    timezone: clean(
      stringAt(source.start, ["timeZone", "timezone"]) ??
        stringAt(source.end, ["timeZone", "timezone"]) ??
        source.timeZone ??
        source.timezone,
      100,
    ),
    allDay,
    status: clean(source.status, 100),
    location: clean(source.location, 500),
    descriptionSnippet: clean(
      source.description ?? source.details ?? source.notes,
    ),
    attendeeCount: attendees.length,
    selfResponseStatus: clean(
      self?.responseStatus ?? self?.response_status ?? self?.status,
      100,
    ),
    ...meetingMetadata(source),
  };
}

function eventArray(response: unknown): unknown[] {
  if (Array.isArray(response)) return response;
  const outer = record(response);
  const inner = record(outer?.data ?? outer?.result ?? outer?.response);
  for (const source of [inner, outer])
    for (const key of ["items", "events", "results"])
      if (Array.isArray(source?.[key])) return source[key] as unknown[];
  return [];
}

export function projectCalendarResponse(
  response: unknown,
  maxResults: number,
  queryTimezone: string,
) {
  return listCalendarEventsOutputSchema.parse({
    provider: "google_calendar",
    status: "ok",
    queryTimezone,
    events: eventArray(response)
      .flatMap((item) => {
        const event = projectCalendarEvent(item);
        return event ? [event] : [];
      })
      .slice(0, maxResults),
  });
}

function scalar(value: unknown) {
  return typeof value === "string" || typeof value === "number"
    ? String(value).toUpperCase()
    : undefined;
}

function structuredErrorTokens(error: unknown) {
  const tokens: string[] = [];
  const seen = new Set<object>();
  const queue: Array<{ depth: number; value: unknown }> = [
    { depth: 0, value: error },
  ];
  let visited = 0;
  while (queue.length && visited < 64) {
    const current = queue.shift();
    if (!current || current.depth > 6) continue;
    const source = record(current.value);
    if (!source || seen.has(source)) continue;
    seen.add(source);
    visited += 1;
    for (const key of ["code", "name", "slug", "status"]) {
      const value = scalar(source[key]);
      if (value) tokens.push(value);
    }
    for (const key of ["errorCode", "error_code"]) {
      const value = scalar(source[key]);
      if (value) tokens.push(value);
    }
    const children = new Set<unknown>();
    for (const key of ["cause", "error", "data", "response", "details", "body"])
      children.add(source[key]);
    for (const value of Object.values(source)) {
      children.add(value);
    }
    for (const value of children) {
      if (record(value)) queue.push({ depth: current.depth + 1, value });
      else if (Array.isArray(value)) {
        for (const item of value) {
          if (record(item))
            queue.push({ depth: current.depth + 1, value: item });
        }
      }
    }
  }
  return tokens;
}

export function classifyCalendarError(error: unknown): CalendarFailure {
  const values = structuredErrorTokens(error);
  const has = (pattern: RegExp) => values.some((value) => pattern.test(value));
  if (
    has(
      /(?:^|[_-])AUTH[_-]?REQUIRED$|CONNECTED[_-]?ACCOUNT[_-]?NOT[_-]?FOUND|CONNECTEDACCOUNTNOTFOUND(?:ERROR)?/,
    )
  )
    return "not_connected";
  if (
    has(
      /MULTIPLE[_-]?CONNECTED[_-]?ACCOUNTS|MULTIPLECONNECTEDACCOUNTS(?:ERROR)?/,
    )
  )
    return "already_connected";
  if (has(/(?:^|[_-])TOOL[_-]?NOT[_-]?FOUND|TOOLNOTFOUND(?:ERROR)?/))
    return "tool_missing";
  if (has(/^429$|RATE[_-]?LIMIT(?:ED)?|TOO[_-]?MANY[_-]?REQUESTS/))
    return "rate_limited";
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (/connected account (?:was )?not found|auth[_ ]required/.test(message))
    return "not_connected";
  if (/multiple connected accounts/.test(message)) return "already_connected";
  if (/tool .*not found/.test(message)) return "tool_missing";
  if (/rate limit|too many requests/.test(message)) return "rate_limited";
  return "temporary_failure";
}

export interface ResolvedCalendarDateRange {
  timeMax: string;
  timeMin: string;
}

export function resolveCalendarDateRange(
  input: ListCalendarEventsInput["dateRange"],
  timezone: string,
  now = new Date(),
): ResolvedCalendarDateRange {
  if ("preset" in input) {
    const today = formatDateInTimezone(now, timezone);
    const thisWeek = startOfWeek(today);
    const [from, toExclusive] =
      input.preset === "today"
        ? [today, shiftDate(today, 1)]
        : input.preset === "tomorrow"
          ? [shiftDate(today, 1), shiftDate(today, 2)]
          : input.preset === "yesterday"
            ? [shiftDate(today, -1), today]
            : input.preset === "this_week"
              ? [thisWeek, shiftDate(thisWeek, 7)]
              : input.preset === "next_week"
                ? [shiftDate(thisWeek, 7), shiftDate(thisWeek, 14)]
                : [today, shiftDate(today, 7)];
    return {
      timeMin: localMidnightIso(from, timezone),
      timeMax: localMidnightIso(toExclusive, timezone),
    };
  }
  return {
    timeMin: /^\d{4}-\d{2}-\d{2}$/.test(input.from)
      ? localMidnightIso(input.from, timezone)
      : input.from,
    timeMax: /^\d{4}-\d{2}-\d{2}$/.test(input.to)
      ? localMidnightIso(shiftDate(input.to, 1), timezone)
      : input.to,
  };
}

export function buildCalendarListArguments(
  range: ResolvedCalendarDateRange,
  maxResults: number,
) {
  return {
    calendarId: "primary",
    maxResults,
    orderBy: "startTime",
    singleEvents: true,
    timeMax: range.timeMax,
    timeMin: range.timeMin,
  };
}

export function createComposioCalendarClient(
  apiKey: string,
): CalendarProviderClient {
  const instance = import("@composio/core").then(
    ({ Composio }) => new Composio({ apiKey, allowTracking: false }),
  );
  return {
    async findActiveConnection(input) {
      const client = await instance;
      const result = await client.connectedAccounts.list(
        composioConnectionFilters(input),
      );
      const items = Array.isArray(result)
        ? result
        : ((record(result)?.items as unknown[] | undefined) ?? []);
      return items.some((item) =>
        isActiveGoogleCalendarAccount(item, input.authConfigId),
      );
    },
    async connect(input) {
      const client = await instance;
      const request = await client.connectedAccounts.link(
        input.userId,
        input.authConfigId,
        {
          allowMultiple: false,
          ...(input.callbackUrl ? { callbackUrl: input.callbackUrl } : {}),
        },
      );
      return { redirectUrl: request.redirectUrl };
    },
    async listEvents(input) {
      const client = await instance;
      return client.tools.execute(input.actionSlug, {
        arguments: input.arguments,
        dangerouslySkipVersionCheck: true,
        userId: input.userId,
      });
    },
  };
}

export function composioConnectionFilters(input: {
  authConfigId: string;
  userId: string;
}) {
  return {
    userIds: [input.userId],
    toolkitSlugs: [TOOLKIT],
    authConfigIds: [input.authConfigId],
  };
}

export function isActiveGoogleCalendarAccount(
  value: unknown,
  authConfigId: string,
) {
  const account = record(value);
  const authConfig = record(account?.authConfig);
  const toolkit = record(account?.toolkit);
  return (
    scalar(account?.status) === "ACTIVE" &&
    authConfig?.id === authConfigId &&
    scalar(toolkit?.slug) === TOOLKIT.toUpperCase()
  );
}

function settings(env: RuntimeEnv) {
  return parseServerEnv(env);
}

export async function connectGoogleCalendar(
  userId: string,
  dependencies?: { client?: CalendarProviderClient; env?: RuntimeEnv },
) {
  const env = settings(dependencies?.env ?? process.env);
  if (!env.COMPOSIO_API_KEY || !env.COMPOSIO_GOOGLE_CALENDAR_AUTH_CONFIG_ID)
    return connectGoogleCalendarOutputSchema.parse({
      provider: "google_calendar",
      status: "not_configured",
    });
  const client =
    dependencies?.client ?? createComposioCalendarClient(env.COMPOSIO_API_KEY);
  const providerUserId = `sentinel:${userId}`;
  try {
    if (
      await client.findActiveConnection({
        authConfigId: env.COMPOSIO_GOOGLE_CALENDAR_AUTH_CONFIG_ID,
        userId: providerUserId,
      })
    )
      return connectGoogleCalendarOutputSchema.parse({
        provider: "google_calendar",
        status: "connected",
      });
    const result = await client.connect({
      authConfigId: env.COMPOSIO_GOOGLE_CALENDAR_AUTH_CONFIG_ID,
      callbackUrl: env.COMPOSIO_GOOGLE_CALENDAR_CALLBACK_URL,
      userId: providerUserId,
    });
    return connectGoogleCalendarOutputSchema.parse({
      provider: "google_calendar",
      status: result.redirectUrl ? "connection_required" : "connected",
      connectUrl: result.redirectUrl ?? undefined,
    });
  } catch (error) {
    if (classifyCalendarError(error) === "already_connected")
      return connectGoogleCalendarOutputSchema.parse({
        provider: "google_calendar",
        status: "connected",
      });
    throw error;
  }
}

export async function listCalendarEvents(
  userId: string,
  input: ListCalendarEventsInput,
  dependencies?: {
    client?: CalendarProviderClient;
    createSupabase?: typeof createSupabaseServiceClient;
    env?: RuntimeEnv;
    now?: Date;
  },
) {
  const parsed = listCalendarEventsInputSchema.parse(input);
  const supabase = (
    dependencies?.createSupabase ?? createSupabaseServiceClient
  )();
  const queryTimezone = await getUserTimezone(supabase, userId);
  const dateRange = resolveCalendarDateRange(
    parsed.dateRange,
    queryTimezone,
    dependencies?.now,
  );
  const env = settings(dependencies?.env ?? process.env);
  if (!env.COMPOSIO_API_KEY)
    throw new Error("Calendar service is not configured");
  const client =
    dependencies?.client ?? createComposioCalendarClient(env.COMPOSIO_API_KEY);
  try {
    const response = await client.listEvents({
      actionSlug: env.COMPOSIO_GOOGLE_CALENDAR_LIST_EVENTS_ACTION,
      arguments: buildCalendarListArguments(dateRange, parsed.maxResults),
      userId: `sentinel:${userId}`,
    });
    return projectCalendarResponse(response, parsed.maxResults, queryTimezone);
  } catch (error) {
    if (classifyCalendarError(error) === "not_connected")
      return listCalendarEventsOutputSchema.parse({
        provider: "google_calendar",
        status: "not_connected",
        queryTimezone,
        events: [],
      });
    throw error;
  }
}

export const googleCalendarToolkit = TOOLKIT;
