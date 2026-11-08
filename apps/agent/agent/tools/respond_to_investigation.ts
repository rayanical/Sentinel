import { defineTool } from "eve/tools";
import {
  applyInvestigationAction,
  investigationActionInputSchema,
  investigationActionOutputSchema,
} from "../lib/investigation_helpers";

export default defineTool({
  description:
    "Record an explicit user response against one exact investigation and its transaction: recognized, unrecognized, investigate further, or remind later. Resolve the case first and ask if ambiguous. Unrecognized is the user's statement, not a fraud verdict. A reminder needs a user-requested delay or exact instant; never guess a time. Investigate further starts a new independent linked run and returns its start output; continue the adaptive evidence loop and complete that new investigation.",
  inputSchema: investigationActionInputSchema,
  outputSchema: investigationActionOutputSchema,
  execute(input, ctx) {
    return applyInvestigationAction(
      input,
      ctx.session.auth.current,
      ctx.session.id,
    );
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
