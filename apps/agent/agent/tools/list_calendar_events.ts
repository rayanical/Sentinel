import { defineTool } from "eve/tools";
import {
  listCalendarEvents,
  listCalendarEventsInputSchema,
  listCalendarEventsOutputSchema,
} from "../lib/calendar_helpers";

export default defineTool({
  description:
    "List all of the authenticated user's read-only Google Calendar events for a bounded date range. This tool does not perform free-text filtering. Use only for private schedule, travel, timing, or conflict context. The user/entity is always derived from the authenticated Sentinel session; do not ask the model to choose it. Never create, update, delete, invite, or send calendar data to public web tools.",
  inputSchema: listCalendarEventsInputSchema,
  outputSchema: listCalendarEventsOutputSchema,
  async execute(input, ctx) {
    const output = await listCalendarEvents(input, ctx.session.auth.current);
    console.info("Google Calendar events queried", {
      count: output.events.length,
      status: output.status,
    });
    return output;
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
