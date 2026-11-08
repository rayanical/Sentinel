import { defineTool } from "eve/tools";
import {
  getProactiveBatch,
  proactiveBatchContextInputSchema,
  proactiveBatchContextSchema,
} from "../lib/investigation_helpers";

export default defineTool({
  description:
    "Load the transaction snapshots, current Wallet evidence, and persisted findings for the authenticated user's running proactive batch. Call at the start and again when new Wallet evidence arrives or a tool asks you to refresh.",
  inputSchema: proactiveBatchContextInputSchema,
  outputSchema: proactiveBatchContextSchema,
  execute(input, ctx) {
    return getProactiveBatch(input, ctx.session.auth.current, ctx.session.id);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
