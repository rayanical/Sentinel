import { defineTool } from "eve/tools";
import {
  completeInvestigation,
  completeInvestigationInputSchema,
  completeInvestigationOutputSchema,
} from "../lib/investigation_helpers";

export default defineTool({
  description:
    "Complete one running investigation exactly once with bounded, structured findings. Persist facts and source references only, never raw email bodies, calendar payloads, web pages, or transaction JSON.",
  inputSchema: completeInvestigationInputSchema,
  outputSchema: completeInvestigationOutputSchema,
  execute(input, ctx) {
    return completeInvestigation(
      input,
      ctx.session.auth.current,
      ctx.session.id,
    );
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
