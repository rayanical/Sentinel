import { defineTool } from "eve/tools";
import {
  searchGmail,
  searchGmailInputSchema,
  searchGmailOutputSchema,
} from "../lib/gmail_helpers";

export default defineTool({
  description:
    "Search the authenticated user's Gmail using native Gmail query syntax and return up to 10 read-only, readable messages. For an investigation, start with a focused merchant or sender alias plus a relevant date window; broaden the query only when receipt absence could change the assessment. Set includeSpamTrash when broader receipt coverage is materially useful. A missing receipt alone is not evidence of fraud. Use for receipts, orders, travel, subscriptions, and security notices. Never send returned private content to public web-search tools.",
  inputSchema: searchGmailInputSchema,
  outputSchema: searchGmailOutputSchema,
  async execute(input, ctx) {
    return searchGmail(input, ctx.session.auth.current, ctx.session.id);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
