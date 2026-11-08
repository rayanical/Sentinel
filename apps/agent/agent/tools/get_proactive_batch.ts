import { defineTool } from "eve/tools";
import {
  getProactiveBatch,
  proactiveBatchContextInputSchema,
  proactiveBatchContextSchema,
} from "../lib/investigation_helpers";

export default defineTool({
  description:
    "Load all persisted transaction snapshots and existing findings for the authenticated user's currently running proactive batch. Use this once to compare the whole sync before choosing which items need deeper investigation.",
  inputSchema: proactiveBatchContextInputSchema,
  outputSchema: proactiveBatchContextSchema,
  execute(input, ctx) {
    return getProactiveBatch(input, ctx.session.auth.current, ctx.session.id);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
