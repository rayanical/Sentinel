import { defineTool } from "eve/tools";
import {
  createGmailDraft,
  createGmailDraftInputSchema,
  createGmailDraftOutputSchema,
} from "../lib/gmail_helpers";

export default defineTool({
  description:
    "After an explicit user request, save a plain-text refund-request or bank-dispute draft in the user's Gmail for review. Load the exact investigation first and ground the text in its evidence and user statements. Use only an email address explicitly supplied by the user or verified in a selected Gmail message; never guess a recipient. The server verifies Gmail evidence. This creates a draft only and cannot send. If status is unknown, tell the user to check Gmail Drafts before retrying; do not automatically retry.",
  inputSchema: createGmailDraftInputSchema,
  outputSchema: createGmailDraftOutputSchema,
  execute(input, ctx) {
    return createGmailDraft(input, ctx.session.auth.current, ctx.session.id);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
