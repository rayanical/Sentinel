import { defineTool } from "eve/tools";
import {
  createGmailDraft,
  createGmailDraftInputSchema,
  createGmailDraftOutputSchema,
} from "../lib/gmail_helpers";

export default defineTool({
  description:
    "Save a plain-text refund-request or bank-dispute draft in Gmail when requested. Ground it in the exact investigation and the user's statements. A recipient may be supplied by the user, verified in a selected Gmail message, or passed as a research_evidence token from official support research. Never pass a web-researched address as user_provided. Telegram presents the draft and a Send button when approvalId is returned. Only that button can authorize sending. If status is unknown, ask the user to check Gmail Drafts before retrying.",
  inputSchema: createGmailDraftInputSchema,
  outputSchema: createGmailDraftOutputSchema,
  execute(input, ctx) {
    return createGmailDraft(input, ctx.session.auth.current, ctx.session.id);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
