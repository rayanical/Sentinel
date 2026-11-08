import { defineTool } from "eve/tools";
import {
  startInvestigation,
  startInvestigationInputSchema,
  startInvestigationOutputSchema,
} from "../lib/investigation_helpers";

export default defineTool({
  description:
    "Start an independent investigation for one exact transaction owned by the authenticated user and send a brief natural progress update to that user's linked chat. A trusted proactive UUID can be passed directly without query_transactions. The server returns authorization and posting timing separately, any prior assessment for this same transaction and evidence sources required for this run.",
  inputSchema: startInvestigationInputSchema,
  outputSchema: startInvestigationOutputSchema,
  execute(input, ctx) {
    return startInvestigation(input, ctx.session.auth.current, ctx.session.id);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
