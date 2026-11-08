import { defineTool } from "eve/tools";
import {
  recordBatchTriageInputSchema,
  recordBatchTriageOutputSchema,
  recordProactiveBatchTriage,
} from "../lib/investigation_helpers";

export default defineTool({
  description:
    "Persist a concise structured finding for one batch transaction that did not need a detailed investigation. This accepts only likely_explained or insufficient_evidence; use start_investigation for anything concerning or needing user confirmation.",
  inputSchema: recordBatchTriageInputSchema,
  outputSchema: recordBatchTriageOutputSchema,
  execute(input, ctx) {
    return recordProactiveBatchTriage(
      input,
      ctx.session.auth.current,
      ctx.session.id,
    );
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
