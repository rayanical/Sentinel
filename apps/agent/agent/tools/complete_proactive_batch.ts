import { defineTool } from "eve/tools";
import {
  completeProactiveBatch,
  completeProactiveBatchInputSchema,
  completeProactiveBatchOutputSchema,
} from "../lib/investigation_helpers";

export default defineTool({
  description:
    "Finish the coordinated proactive batch after every transaction has a persisted triage finding or detailed investigation. Choose one consolidated notification based on the persisted cases, or suppress notification with a reason. The server enforces case ownership and notification eligibility.",
  inputSchema: completeProactiveBatchInputSchema,
  outputSchema: completeProactiveBatchOutputSchema,
  execute(input, ctx) {
    return completeProactiveBatch(
      input,
      ctx.session.auth.current,
      ctx.session.id,
    );
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
