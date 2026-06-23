import { riskAssessmentSchema } from "@sentinel/schemas";
import { defineTool } from "eve/tools";
import { z } from "zod";

export default defineTool({
  description:
    "Record that a transaction should be shown to the user for review.",
  inputSchema: z.object({
    transactionId: z.string().min(1),
    assessment: riskAssessmentSchema,
    explanation: z.string().min(1),
  }),
  async execute(input) {
    return {
      ok: true,
      flaggedAt: new Date().toISOString(),
      ...input,
    };
  },
});
