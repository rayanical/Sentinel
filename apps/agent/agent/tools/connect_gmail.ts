import { defineTool } from "eve/tools";
import {
  connectGmail,
  connectGmailInputSchema,
  connectGmailOutputSchema,
} from "../lib/gmail_helpers";

export default defineTool({
  description:
    "Start or check the authenticated user's read-only Gmail connection. Use this when private email evidence is needed but Gmail is not connected. This tool cannot send or modify email.",
  inputSchema: connectGmailInputSchema,
  outputSchema: connectGmailOutputSchema,
  async execute(_input, ctx) {
    return connectGmail(ctx.session.auth.current, ctx.session.id);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
