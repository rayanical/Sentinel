import type { Database } from "@sentinel/db";
import { profileTimezoneSchema } from "@sentinel/schemas";
import type { SupabaseClient } from "@supabase/supabase-js";

export const DEFAULT_TIMEZONE = "America/New_York";

type ServiceClient = SupabaseClient<Database>;

export async function getUserTimezone(supabase: ServiceClient, userId: string) {
  const { data, error } = await supabase
    .from("profiles")
    .select("timezone")
    .eq("id", userId)
    .maybeSingle();
  if (error)
    throw new Error("Could not load profile timezone", { cause: error });
  const parsed = profileTimezoneSchema.safeParse(data?.timezone);
  return parsed.success ? parsed.data : DEFAULT_TIMEZONE;
}

export function formatDateInTimezone(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: timezone,
    year: "numeric",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function shiftDate(date: string, days: number) {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

export function startOfWeek(date: string) {
  const value = new Date(`${date}T00:00:00Z`);
  const day = value.getUTCDay();
  return shiftDate(date, day === 0 ? -6 : 1 - day);
}

function timezoneOffsetMs(instant: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    timeZone: timezone,
    year: "numeric",
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return (
    Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      get("hour"),
      get("minute"),
      get("second"),
    ) -
    Math.floor(instant.getTime() / 1_000) * 1_000
  );
}

export function localMidnightIso(date: string, timezone: string) {
  const [year, month, day] = date.split("-").map(Number);
  const localAsUtc = Date.UTC(year, month - 1, day);
  let instant = new Date(localAsUtc);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    instant = new Date(localAsUtc - timezoneOffsetMs(instant, timezone));
  }
  return instant.toISOString();
}
