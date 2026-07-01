import { parseServerEnv } from "@sentinel/config";
import { type AgentSessionAuth, getAuthenticatedUserId } from "@sentinel/core";
import { z } from "zod";

const GOOGLE_CALENDAR_TOOLKIT = "googlecalendar";
const DEFAULT_MAX_RESULTS = 10;
const MAX_RESULTS_CAP = 25;
const MAX_DESCRIPTION_LENGTH = 1_000;
const MAX_ATTENDEES = 10;
const isoDateOrDateTimeSchema = z
  .string()
  .trim()
  .max(40)
  .refine(
    (value) =>
      /^\d{4}-\d{2}-\d{2}$/.test(value) ||
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
        value,
      ),
    "Use an ISO date or date-time with timezone",
  );

type RuntimeEnv = Record<string, string | undefined>;

export interface CalendarConnectionRequest {
  id?: string;
  redirectUrl?: string | null;
  status?: string;
}

export interface CalendarIntegrationClient {
  connect(input: {
    authConfigId: string;
    callbackUrl?: string;
    userId: string;
  }): Promise<CalendarConnectionRequest>;
  listEvents(input: {
    actionSlug: string;
    arguments: Record<string, unknown>;
    userId: string;
  }): Promise<unknown>;
}

export const connectGoogleCalendarInputSchema = z.object({});

export const connectGoogleCalendarOutputSchema = z.object({
  provider: z.literal("google_calendar"),
  status: z.enum(["connection_required", "connected", "not_configured"]),
  connectUrl: z.url().optional(),
  connectionId: z.string().optional(),
});

export const listCalendarEventsInputSchema = z.object({
  dateRange: z
    .object({
      from: isoDateOrDateTimeSchema,
      to: isoDateOrDateTimeSchema,
    })
    .describe("Inclusive ISO date or date-time bounds for the calendar query."),
  maxResults: z.number().int().min(1).max(MAX_RESULTS_CAP).default(10),
});

export const calendarEventSchema = z.object({
  id: z.string().optional(),
  title: z.string().optional(),
  description: z.string().max(MAX_DESCRIPTION_LENGTH).optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  timezone: z.string().optional(),
  status: z.string().optional(),
  location: z.string().optional(),
  attendees: z
    .array(
      z.object({
        name: z.string().optional(),
        email: z.email().optional(),
        responseStatus: z.string().optional(),
        self: z.boolean().optional(),
      }),
    )
    .max(MAX_ATTENDEES)
    .optional(),
  htmlLink: z.url().optional(),
});

export const listCalendarEventsOutputSchema = z.object({
  provider: z.literal("google_calendar"),
  status: z.enum(["ok", "not_connected"]),
  events: z.array(calendarEventSchema).max(MAX_RESULTS_CAP),
  nextPageToken: z.string().optional(),
});

export type ListCalendarEventsInput = z.input<
  typeof listCalendarEventsInputSchema
>;
export type CalendarEvent = z.infer<typeof calendarEventSchema>;

function runtimeEnv() {
  return (globalThis as { process?: { env: RuntimeEnv } }).process?.env ?? {};
}

function cleanText(value: unknown, maximumLength = 240) {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  return cleaned.length <= maximumLength
    ? cleaned
    : `${cleaned.slice(0, maximumLength - 3).trimEnd()}...`;
}

function firstString(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = cleanText(record[key]);
    if (value) return value;
  }
  return undefined;
}

function dateLike(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  return firstString(record, ["dateTime", "date", "datetime", "time"]);
}

function timezoneLike(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  return firstString(record, ["timeZone", "timezone", "tz"]);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function errorText(error: unknown) {
  if (!error || typeof error !== "object") {
    return error instanceof Error ? error.message.toLowerCase() : "";
  }
  const record = error as Record<string, unknown>;
  const parts = [
    error instanceof Error ? error.message : undefined,
    record.name,
    record.code,
    record.status,
    record.type,
    record.details,
    record.data,
    record.response,
    record.cause,
  ];
  return parts
    .flatMap((part) => {
      if (typeof part === "string") return [part];
      if (part && typeof part === "object") {
        try {
          return [JSON.stringify(part)];
        } catch {
          return [];
        }
      }
      return [];
    })
    .join(" ")
    .toLowerCase();
}

function sanitizeCalendarAttendees(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  const attendees = value
    .flatMap((attendee) => {
      const record = asRecord(attendee);
      if (!record) return [];
      const email = firstString(record, ["email"]);
      const parsedEmail = email ? z.email().safeParse(email) : undefined;
      const name = firstString(record, ["displayName", "name"]);
      const responseStatus = firstString(record, [
        "responseStatus",
        "response_status",
        "status",
      ]);
      const self = typeof record.self === "boolean" ? record.self : undefined;
      if (
        !name &&
        !parsedEmail?.success &&
        !responseStatus &&
        self === undefined
      ) {
        return [];
      }
      return [
        {
          name,
          email: parsedEmail?.success ? parsedEmail.data : undefined,
          responseStatus,
          self,
        },
      ];
    })
    .slice(0, MAX_ATTENDEES);
  return attendees.length ? attendees : undefined;
}

function extractEventArray(response: unknown): unknown[] {
  if (Array.isArray(response)) return response;
  const record = asRecord(response);
  if (!record) return [];
  const data = record.data ?? record.result ?? record.response;
  if (Array.isArray(data)) return data;
  const dataRecord = asRecord(data);
  if (dataRecord) {
    for (const key of ["items", "events", "results"]) {
      const value = dataRecord[key];
      if (Array.isArray(value)) return value;
    }
  }
  for (const key of ["items", "events", "results"]) {
    const value = record[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

function extractNextPageToken(response: unknown) {
  const record = asRecord(response);
  const data = asRecord(record?.data ?? record?.result ?? record?.response);
  return firstString(data ?? record ?? {}, [
    "nextPageToken",
    "next_page_token",
  ]);
}

export function composioUserIdFromAuth(
  auth: AgentSessionAuth | null | undefined,
) {
  return `sentinel:${getAuthenticatedUserId(auth)}`;
}

export function sanitizeCalendarEvent(value: unknown): CalendarEvent | null {
  const record = asRecord(value);
  if (!record) return null;
  const start = dateLike(record.start ?? record.startTime ?? record.start_time);
  const end = dateLike(record.end ?? record.endTime ?? record.end_time);
  const title = firstString(record, ["summary", "title", "name"]);
  if (!title && !start && !end) return null;
  return calendarEventSchema.parse({
    id: firstString(record, ["id", "eventId", "event_id"]),
    title,
    description: firstString(record, [
      "description",
      "details",
      "notes",
    ])?.slice(0, MAX_DESCRIPTION_LENGTH),
    start,
    end,
    timezone:
      timezoneLike(record.start) ??
      timezoneLike(record.end) ??
      firstString(record, ["timeZone", "timezone"]),
    status: firstString(record, ["status"]),
    location: firstString(record, ["location"]),
    attendees: sanitizeCalendarAttendees(record.attendees),
    htmlLink: firstString(record, ["htmlLink", "html_link"]),
  });
}

export function sanitizeCalendarEventsResponse(
  response: unknown,
  maxResults: number,
) {
  const events = extractEventArray(response)
    .flatMap((event) => {
      const sanitized = sanitizeCalendarEvent(event);
      return sanitized ? [sanitized] : [];
    })
    .slice(0, maxResults);

  return listCalendarEventsOutputSchema.parse({
    provider: "google_calendar",
    status: "ok",
    events,
    nextPageToken: extractNextPageToken(response),
  });
}

export function buildCalendarListArguments(input: ListCalendarEventsInput) {
  const parsed = listCalendarEventsInputSchema.parse(input);
  return {
    calendarId: "primary",
    maxResults: parsed.maxResults,
    orderBy: "startTime",
    singleEvents: true,
    timeMax: parsed.dateRange.to,
    timeMin: parsed.dateRange.from,
  };
}

export function createComposioCalendarClient(
  apiKey: string,
): CalendarIntegrationClient {
  const composio = import("@composio/core").then(
    ({ Composio }) => new Composio({ apiKey, allowTracking: false }),
  );
  return {
    async connect(input) {
      const client = await composio;
      const request = await client.connectedAccounts.link(
        input.userId,
        input.authConfigId,
        {
          allowMultiple: false,
          ...(input.callbackUrl ? { callbackUrl: input.callbackUrl } : {}),
        },
      );
      return {
        id: request.id,
        redirectUrl: request.redirectUrl,
        status: request.status,
      };
    },
    async listEvents(input) {
      const client = await composio;
      return client.tools.execute(input.actionSlug, {
        arguments: input.arguments,
        dangerouslySkipVersionCheck: true,
        userId: input.userId,
      });
    },
  };
}

export async function connectGoogleCalendar(
  auth: AgentSessionAuth | null | undefined,
  dependencies?: {
    client?: CalendarIntegrationClient;
    env?: RuntimeEnv;
  },
) {
  const userId = composioUserIdFromAuth(auth);
  const env = parseServerEnv(dependencies?.env ?? runtimeEnv());
  if (!env.COMPOSIO_API_KEY || !env.COMPOSIO_GOOGLE_CALENDAR_AUTH_CONFIG_ID) {
    return connectGoogleCalendarOutputSchema.parse({
      provider: "google_calendar",
      status: "not_configured",
    });
  }

  const client =
    dependencies?.client ?? createComposioCalendarClient(env.COMPOSIO_API_KEY);
  let request: CalendarConnectionRequest;
  try {
    request = await client.connect({
      authConfigId: env.COMPOSIO_GOOGLE_CALENDAR_AUTH_CONFIG_ID,
      callbackUrl: env.COMPOSIO_GOOGLE_CALENDAR_CALLBACK_URL,
      userId,
    });
  } catch (error) {
    const message = errorText(error);
    if (message.includes("multiple connected accounts")) {
      return connectGoogleCalendarOutputSchema.parse({
        provider: "google_calendar",
        status: "connected",
      });
    }
    throw new Error("Google Calendar connection is temporarily unavailable");
  }

  return connectGoogleCalendarOutputSchema.parse({
    provider: "google_calendar",
    status: request.redirectUrl ? "connection_required" : "connected",
    connectUrl: request.redirectUrl ?? undefined,
    connectionId: request.id,
  });
}

export async function listCalendarEvents(
  input: ListCalendarEventsInput,
  auth: AgentSessionAuth | null | undefined,
  dependencies?: {
    client?: CalendarIntegrationClient;
    env?: RuntimeEnv;
  },
) {
  const userId = composioUserIdFromAuth(auth);
  const env = parseServerEnv(dependencies?.env ?? runtimeEnv());
  if (!env.COMPOSIO_API_KEY) {
    throw new Error("Google Calendar is not configured");
  }

  const parsed = listCalendarEventsInputSchema.parse(input);
  const client =
    dependencies?.client ?? createComposioCalendarClient(env.COMPOSIO_API_KEY);

  try {
    const response = await client.listEvents({
      actionSlug: env.COMPOSIO_GOOGLE_CALENDAR_LIST_EVENTS_ACTION,
      arguments: buildCalendarListArguments(parsed),
      userId,
    });
    return sanitizeCalendarEventsResponse(response, parsed.maxResults);
  } catch (error) {
    const message = errorText(error);
    if (
      message.includes("connected account") ||
      message.includes("no connection") ||
      message.includes("not connected") ||
      message.includes("connection_required") ||
      message.includes("auth_required") ||
      message.includes("unauthorized")
    ) {
      return listCalendarEventsOutputSchema.parse({
        provider: "google_calendar",
        status: "not_connected",
        events: [],
      });
    }
    throw new Error("Google Calendar is temporarily unavailable");
  }
}

export const googleCalendarToolkit = GOOGLE_CALENDAR_TOOLKIT;
export const defaultCalendarMaxResults = DEFAULT_MAX_RESULTS;
