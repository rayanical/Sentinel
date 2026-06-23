import { defineTool } from "eve/tools";
import { z } from "zod";

export default defineTool({
  description:
    "Draft a short, casual explanation for why a charge is being reviewed.",
  inputSchema: z.object({
    merchantName: z.string().min(1),
    amount: z.number(),
    reasons: z.array(z.string()).default([]),
  }),
  async execute({ merchantName, amount, reasons }) {
    const reasonText =
      reasons.length > 0
        ? reasons.join(" ")
        : "I do not have enough evidence yet.";

    return {
      message: `Hey, this ${merchantName} charge for $${amount.toFixed(
        2,
      )} caught my eye. ${reasonText}`,
    };
  },
});
