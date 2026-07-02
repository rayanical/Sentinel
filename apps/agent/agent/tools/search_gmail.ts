import { defineTool } from "eve/tools";
import {
  searchGmail,
  searchGmailInputSchema,
  searchGmailOutputSchema,
} from "../lib/gmail_helpers";

export default defineTool({
  description:
    "Search the authenticated user's Gmail using native Gmail query syntax and return up to 10 read-only, readable messages. Use for private receipts, orders, travel, subscriptions, security notices, and investigation evidence. Never send returned private content to public web-search tools.",
  inputSchema: searchGmailInputSchema,
  outputSchema: searchGmailOutputSchema,
  async execute(input, ctx) {
    return searchGmail(input, ctx.session.auth.current, ctx.session.id);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
