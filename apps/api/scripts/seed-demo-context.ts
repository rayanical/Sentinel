import { Composio } from "@composio/core";
import { createClient } from "@supabase/supabase-js";

const email = "sentinel.test.10@gmail.com";
if (
  !process.env.COMPOSIO_API_KEY ||
  !process.env.SUPABASE_URL ||
  !process.env.SUPABASE_SERVICE_ROLE_KEY
)
  throw new Error("Context seeding requires Composio and Supabase credentials");

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
);
const users = await supabase.auth.admin.listUsers({ perPage: 1000 });
if (users.error) throw users.error;
const user = users.data.users.find((item) => item.email === email);
if (!user) throw new Error("Demo user not found");

const composio = new Composio({
  apiKey: process.env.COMPOSIO_API_KEY,
  allowTracking: false,
});
const userId = `sentinel:${user.id}`;
const refresh = process.argv.includes("--refresh");

async function run(slug: string, args: Record<string, unknown>) {
  const result = await composio.tools.execute(slug, {
    userId,
    arguments: args,
    dangerouslySkipVersionCheck: true,
  });
  if (result.successful === false) throw new Error(`${slug}: ${result.error}`);
  return result.data;
}

function records(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value))
    return value.filter(
      (item): item is Record<string, unknown> =>
        typeof item === "object" && item !== null && !Array.isArray(item),
    );
  if (typeof value !== "object" || value === null) return [];
  const row = value as Record<string, unknown>;
  for (const key of [
    "messages",
    "events",
    "event_data",
    "items",
    "results",
    "data",
  ]) {
    const nested = row[key];
    if (Array.isArray(nested)) return records(nested);
    if (nested && typeof nested === "object") {
      return records(nested);
    }
  }
  return [row];
}

function providerId(value: Record<string, unknown>) {
  for (const key of ["id", "message_id", "messageId", "event_id", "eventId"]) {
    if (typeof value[key] === "string") return value[key] as string;
  }
  return null;
}

function localDate(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function nextDate(day: string) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function localTime(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(date);
}

async function removeMessages(query: string) {
  const result = await run("GMAIL_FETCH_EMAILS", {
    user_id: "me",
    query,
    max_results: 50,
    ids_only: true,
  });
  for (const message of records(result)) {
    const id = providerId(message);
    if (!id) continue;
    await run("GMAIL_MOVE_TO_TRASH", {
      user_id: "me",
      message_id: id,
    });
  }
}

async function deleteEvents(query: string, now: number) {
  const result = await run("GOOGLECALENDAR_FIND_EVENT", {
    calendar_id: "primary",
    query,
    time_min: new Date(now - 370 * 86_400_000).toISOString(),
    time_max: new Date(now + 370 * 86_400_000).toISOString(),
    max_results: 100,
  });
  for (const event of records(result)) {
    const summary = event.summary;
    if (
      typeof summary !== "string" ||
      (query === "Sentinel demo" && !summary.includes("Sentinel demo")) ||
      (query === "Chicago team offsite" && summary !== "Chicago team offsite")
    )
      continue;
    const id = providerId(event);
    if (!id) continue;
    await run("GOOGLECALENDAR_DELETE_EVENT", {
      calendar_id: "primary",
      event_id: id,
    });
  }
}

const now = Date.now();
const day = localDate(new Date(now), "America/New_York");
const nextDay = nextDate(day);

if (refresh) {
  await removeMessages('"HM-804316"');
  await removeMessages('"AB-582-019-463"');
  await removeMessages('subject:"Flight status update: UA 1664"');
  await deleteEvents("Chicago team offsite", now);
}

// Retire only the visibly marked fixture records created by the earlier seed.
await removeMessages('subject:"Sentinel demo"');
await deleteEvents("Sentinel demo", now);

const receipts = [
  {
    orderNumber: "HM-804316",
    subject: "Your Harbor Market receipt",
    from: "Harbor Market <receipts@harbormarket.com>",
    date: new Date(now - 20 * 60_000),
    body: (date: Date) =>
      `Thanks for shopping at Harbor Market.\n\nChicago, IL\n${localTime(date, "America/Chicago")}\n\nGroceries and pantry items       $24.60\nTotal                            $24.60\n\nOrder number: HM-804316\nPayment: Card\n\nQuestions about this receipt? Reply to this email and include your order number.`,
  },
  {
    orderNumber: "AB-582-019-463",
    subject: "Your Allbirds store receipt",
    from: "Allbirds <orders@allbirds.com>",
    date: new Date(now - 3 * 60_000),
    body: (date: Date) =>
      `Thanks for visiting Allbirds.\n\nBoston store\n${localTime(date, "America/New_York")}\n\nWool Runner                       $89.00\nTotal                             $89.00\n\nOrder number: AB-582-019-463\nPayment: Card\n\nKeep this receipt if you need help with your purchase.`,
  },
];

for (const receipt of receipts) {
  const existing = await run("GMAIL_FETCH_EMAILS", {
    user_id: "me",
    query: `"${receipt.orderNumber}"`,
    max_results: 10,
    ids_only: true,
  });
  if (records(existing).some((message) => providerId(message))) continue;
  const raw = [
    `From: ${receipt.from}`,
    `To: ${email}`,
    `Subject: ${receipt.subject}`,
    `Date: ${receipt.date.toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    receipt.body(receipt.date),
  ].join("\r\n");
  await run("GMAIL_INSERT_MESSAGE", {
    user_id: "me",
    raw: Buffer.from(raw).toString("base64url"),
    internalDateSource: "dateHeader",
  });
  console.log(`Added ${receipt.subject} (${receipt.orderNumber})`);
}

const flightOrder = "UA 1664";
const flightQuery = 'subject:"Flight status update: UA 1664"';
const existingFlight = await run("GMAIL_FETCH_EMAILS", {
  user_id: "me",
  query: flightQuery,
  max_results: 10,
  ids_only: true,
});
if (records(existingFlight).length === 0) {
  const arrival = new Date(now - 2 * 60 * 60_000);
  const raw = [
    "From: United Airlines <flightstatus@united.com>",
    `To: ${email}`,
    `Subject: Flight status update: ${flightOrder} to Chicago`,
    `Date: ${arrival.toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    `Flight ${flightOrder} from Boston (BOS) to Chicago O'Hare (ORD) has arrived.\n\nArrival time: ${localTime(arrival, "America/Chicago")}\n\nWe hope you had a comfortable flight.`,
  ].join("\r\n");
  await run("GMAIL_INSERT_MESSAGE", {
    user_id: "me",
    raw: Buffer.from(raw).toString("base64url"),
    internalDateSource: "dateHeader",
  });
  console.log(`Added the ${flightOrder} arrival update`);
}

const oldMeetings = await run("GOOGLECALENDAR_FIND_EVENT", {
  calendar_id: "primary",
  query: "Chicago team offsite",
  time_min: new Date(now - 2 * 86_400_000).toISOString(),
  time_max: new Date(now + 2 * 86_400_000).toISOString(),
  max_results: 10,
});
if (records(oldMeetings).length === 0) {
  await run("GOOGLECALENDAR_CREATE_EVENT", {
    calendar_id: "primary",
    summary: "Chicago team offsite",
    location: "Chicago, IL",
    description: "In-person planning sessions with the Midwest team.",
    start_date: day,
    end_date: nextDay,
    timezone: "America/New_York",
    attendees: [],
    exclude_organizer: true,
    create_meeting_room: false,
    send_updates: "none",
  });
  console.log(`Added an all-day Chicago team offsite for ${day}`);
} else console.log(`Chicago team offsite already exists for ${day}`);
