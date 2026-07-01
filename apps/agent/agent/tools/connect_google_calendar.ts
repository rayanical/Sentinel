import { defineTool } from "eve/tools";
import {
  connectGoogleCalendar,
  connectGoogleCalendarInputSchema,
  connectGoogleCalendarOutputSchema,
} from "../lib/calendar_helpers";

export default defineTool({
  description:
    "Start or check the authenticated user's read-only Google Calendar connection through Composio. Use this when calendar context is needed but the user has not connected Google Calendar yet. Never expose Composio secrets.",
  inputSchema: connectGoogleCalendarInputSchema,
  outputSchema: connectGoogleCalendarOutputSchema,
  async execute(_input, ctx) {
    return connectGoogleCalendar(ctx.session.auth.current, ctx.session.id);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
