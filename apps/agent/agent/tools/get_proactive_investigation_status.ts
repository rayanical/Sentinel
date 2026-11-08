import { defineTool } from "eve/tools";
import {
  getProactiveBatchStatusInputSchema,
  getProactiveBatchStatusOutputSchema,
  getProactiveInvestigationStatus,
} from "../lib/investigation_helpers";

export default defineTool({
  description:
    "Check the authenticated user's ongoing proactive investigations and persisted per-transaction progress. This reads the database directly and never waits for a background Eve session.",
  inputSchema: getProactiveBatchStatusInputSchema,
  outputSchema: getProactiveBatchStatusOutputSchema,
  execute(_input, ctx) {
    return getProactiveInvestigationStatus(
      ctx.session.auth.current,
      ctx.session.id,
    );
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
