import { defineTool } from "eve/tools";
import {
  createGmailDraft,
  createGmailDraftInputSchema,
  createGmailDraftOutputSchema,
} from "../lib/gmail_helpers";

export default defineTool({
  description:
    "Save a plain-text refund-request or bank-dispute draft in the user's Gmail for review when the user asks Sentinel to help resolve the case. Load the exact investigation and ground the text in its evidence and user statements. A recipient may be supplied by the user, verified in a selected Gmail message, or passed as a research_evidence token from official support research for the same case and purpose. Never pass a web-researched address as user_provided. This creates a draft only and cannot send. If status is unknown, tell the user to check Gmail Drafts before retrying; do not automatically retry.",
  inputSchema: createGmailDraftInputSchema,
  outputSchema: createGmailDraftOutputSchema,
  execute(input, ctx) {
    return createGmailDraft(input, ctx.session.auth.current, ctx.session.id);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
