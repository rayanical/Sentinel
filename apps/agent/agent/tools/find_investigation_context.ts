import { defineTool } from "eve/tools";
import {
  findInvestigationContexts,
  findInvestigationContextsInputSchema,
  findInvestigationContextsOutputSchema,
} from "../lib/investigation_helpers";

export default defineTool({
  description:
    "Retrieve the authenticated user's persisted investigation cases and exact transaction context. Use for a prior alert, why-it-was-flagged follow-up, user decision, reopening, or an evidence-grounded draft when the case is absent from current session context. Select an exact case or transaction, or page recent cases with nextBefore. Clarify when several cases fit.",
  inputSchema: findInvestigationContextsInputSchema,
  outputSchema: findInvestigationContextsOutputSchema,
  execute(input, ctx) {
    return findInvestigationContexts(
      input,
      ctx.session.auth.current,
      ctx.session.id,
    );
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
