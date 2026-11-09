import { Composio } from "@composio/core";
import { createClient } from "@supabase/supabase-js";

const email = "sentinel.test.10@gmail.com";
if (
  !process.env.COMPOSIO_API_KEY ||
  !process.env.SUPABASE_URL ||
  !process.env.SUPABASE_SERVICE_ROLE_KEY
)
  throw new Error("Demo seeding requires Composio and Supabase credentials");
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
async function run(slug: string, args: Record<string, unknown>) {
  const result = await composio.tools.execute(slug, {
    userId,
    arguments: args,
    dangerouslySkipVersionCheck: true,
  });
  if (result.successful === false) throw new Error(`${slug}: ${result.error}`);
  return result.data;
}
const now = Date.now();
const day = new Date(now).toISOString().slice(0, 10);
const tag = `Sentinel demo ${day}${process.argv.includes("--refresh") ? ` ${Date.now()}` : ""}`;
const existing = await run("GMAIL_FETCH_EMAILS", {
  user_id: "me",
  query: `subject:"${tag}"`,
  max_results: 10,
  ids_only: true,
});
const messages = (existing as { messages?: unknown[] })?.messages ?? [];
if (messages.length === 0) {
  for (const item of [
    {
      subject: `${tag} | Your Harbor Market receipt`,
      from: "Harbor Market <receipts@sentinel-demo.invalid>",
      body: `Thanks for stopping by Harbor Market in Chicago.\n\nCard purchase: $24.60\nItems: groceries\nPurchased: ${new Date(now - 20 * 60_000).toISOString()}\nReceipt: DEMO-HM-2460\n\nThis is synthetic demonstration data.`,
    },
    {
      subject: `${tag} | Your Chicago trip`,
      from: "Travel confirmation <travel@sentinel-demo.invalid>",
      body: `Your flight to Chicago has arrived.\n\nDestination: Chicago O'Hare (ORD)\nArrival: ${new Date(now - 2 * 3_600_000).toISOString()}\n\nThis is synthetic demonstration data.`,
    },
  ]) {
    const raw = [
      `From: ${item.from}`,
      `To: ${email}`,
      `Subject: ${item.subject}`,
      `Date: ${new Date(now - 60_000).toUTCString()}`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "",
      item.body,
    ].join("\r\n");
    await run("GMAIL_INSERT_MESSAGE", {
      user_id: "me",
      raw: Buffer.from(raw).toString("base64url"),
      internalDateSource: "dateHeader",
    });
    console.log(`Inserted ${item.subject}`);
  }
} else console.log(`Demo emails already present for ${day}`);
const events = await run("GOOGLECALENDAR_FIND_EVENT", {
  calendar_id: "primary",
  query: tag,
  time_min: new Date(now - 86_400_000).toISOString(),
  time_max: new Date(now + 86_400_000).toISOString(),
  max_results: 10,
});
if (JSON.stringify(events).includes(tag))
  console.log(`Demo meeting already present for ${day}`);
else {
  await run("GOOGLECALENDAR_CREATE_EVENT", {
    calendar_id: "primary",
    summary: `${tag} | Chicago team meeting`,
    location: "Chicago, IL",
    description: "In-person meeting. Synthetic demonstration data.",
    start_datetime: new Date(now - 30 * 60_000).toISOString(),
    end_datetime: new Date(now + 90 * 60_000).toISOString(),
    timezone: "America/Chicago",
    attendees: [],
    exclude_organizer: true,
    create_meeting_room: false,
    send_updates: "none",
  });
  console.log(`Created demo meeting for ${day}`);
}
