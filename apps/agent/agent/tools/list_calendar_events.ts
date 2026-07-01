import { defineTool } from "eve/tools";
import {
  listCalendarEvents,
  listCalendarEventsInputSchema,
  listCalendarEventsOutputSchema,
} from "../lib/calendar_helpers";

export default defineTool({
  description:
    "List all of the authenticated user's read-only Google Calendar events for a bounded date range. Use presets for relative requests such as today or this week; Hono resolves them using the user's profile timezone. This tool does not perform free-text filtering. Use only for private schedule, travel, timing, or conflict context. The user/entity is always derived from the authenticated Sentinel session; do not ask the model to choose it. Never create, update, delete, invite, or send calendar data to public web tools.",
  inputSchema: listCalendarEventsInputSchema,
  outputSchema: listCalendarEventsOutputSchema,
  async execute(input, ctx) {
    return listCalendarEvents(input, ctx.session.auth.current, ctx.session.id);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
