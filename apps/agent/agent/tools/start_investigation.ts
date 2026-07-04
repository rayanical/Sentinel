import { defineTool } from "eve/tools";
import {
  startInvestigation,
  startInvestigationInputSchema,
  startInvestigationOutputSchema,
} from "../lib/investigation_helpers";

export default defineTool({
  description:
    "Start a manual investigation for one exact transaction owned by the authenticated user and send a brief natural progress update to that user's linked chat. Omit parentInvestigationId for a first investigation. Include it only when continuing a completed investigation for this exact transaction, using the real ID returned by that successful run; never use a placeholder ID.",
  inputSchema: startInvestigationInputSchema,
  outputSchema: startInvestigationOutputSchema,
  execute(input, ctx) {
    return startInvestigation(input, ctx.session.auth.current, ctx.session.id);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
