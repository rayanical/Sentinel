import { z } from "zod";
import { profileTimezoneSchema } from "./profile";

const MAX_RANGE_MS = 90 * 24 * 60 * 60 * 1_000;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const isoDateTime =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

function parseBoundary(value: string) {
  if (!isoDate.test(value) && !isoDateTime.test(value)) return undefined;
  const [datePart, timePart] = value.split("T");
  const [year, month, day] = datePart.split("-").map(Number);
  const canonicalDate = new Date(Date.UTC(year, month - 1, day));
  if (
    canonicalDate.getUTCFullYear() !== year ||
    canonicalDate.getUTCMonth() !== month - 1 ||
    canonicalDate.getUTCDate() !== day
  )
    return undefined;
  if (timePart) {
    const match = timePart.match(
      /^(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|([+-])(\d{2}):(\d{2}))$/,
    );
    if (!match) return undefined;
    const [, hour, minute, second, , offsetHour = "0", offsetMinute = "0"] =
      match;
    if (
      +hour > 23 ||
      +minute > 59 ||
      +second > 59 ||
      +offsetHour > 23 ||
      +offsetMinute > 59
    )
      return undefined;
  }
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return undefined;
  return timestamp;
}

export const calendarBoundarySchema = z
  .string()
  .trim()
  .max(40)
  .refine((value) => parseBoundary(value) !== undefined, {
    message: "Use a real ISO date or date-time with timezone",
  });

export const connectGoogleCalendarInputSchema = z.object({}).strict();

export const connectGoogleCalendarOutputSchema = z.object({
  provider: z.literal("google_calendar"),
  status: z.enum(["connection_required", "connected", "not_configured"]),
  connectUrl: z.url().optional(),
});

export const calendarDatePresetSchema = z.enum([
  "today",
  "tomorrow",
  "yesterday",
  "this_week",
  "next_week",
  "next_7_days",
]);

const explicitCalendarDateRangeSchema = z
  .object({
    from: calendarBoundarySchema,
    to: calendarBoundarySchema,
  })
  .strict();

const presetCalendarDateRangeSchema = z
  .object({ preset: calendarDatePresetSchema })
  .strict();

export const listCalendarEventsInputSchema = z
  .object({
    dateRange: z.union([
      presetCalendarDateRangeSchema,
      explicitCalendarDateRangeSchema,
    ]),
    maxResults: z.number().int().min(1).max(25).default(10),
  })
  .strict()
  .superRefine(({ dateRange }, ctx) => {
    if ("preset" in dateRange) return;
    const from = parseBoundary(dateRange.from);
    const to = parseBoundary(dateRange.to);
    if (from === undefined || to === undefined) return;
    if (from > to)
      ctx.addIssue({
        code: "custom",
        message: "dateRange.from must be on or before dateRange.to",
      });
    else if (to - from > MAX_RANGE_MS)
      ctx.addIssue({
        code: "custom",
        message: "Calendar date range cannot exceed 90 days",
      });
  });

export const calendarEventSchema = z.object({
  id: z.string().optional(),
  title: z.string().optional(),
  start: z.string(),
  end: z.string(),
  timezone: z.string().optional(),
  allDay: z.boolean(),
  status: z.string().optional(),
  location: z.string().optional(),
  descriptionSnippet: z.string().max(500).optional(),
  attendeeCount: z.number().int().nonnegative(),
  selfResponseStatus: z.string().optional(),
  hasMeetingLink: z.boolean(),
  meetingProvider: z.enum(["google_meet", "zoom", "teams", "other"]).optional(),
});

export const listCalendarEventsOutputSchema = z.object({
  provider: z.literal("google_calendar"),
  status: z.enum(["ok", "not_connected"]),
  queryTimezone: profileTimezoneSchema,
  events: z.array(calendarEventSchema).max(25),
});

export type ListCalendarEventsInput = z.input<
  typeof listCalendarEventsInputSchema
>;
export type CalendarEvent = z.infer<typeof calendarEventSchema>;
