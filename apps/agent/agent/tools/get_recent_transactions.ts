import { defineTool } from "eve/tools";
import { z } from "zod";

export default defineTool({
  description:
    "Return recent transactions for a user. Currently backed by local mock data.",
  inputSchema: z.object({
    userId: z.string().min(1),
    limit: z.number().int().min(1).max(50).default(10),
  }),
  async execute({ userId, limit }) {
    return {
      userId,
      transactions: [
        {
          id: "txn_local_blue_bottle",
          userId,
          accountId: "acct_local",
          merchantName: "Blue Bottle Coffee",
          amount: 8.75,
          isoCurrencyCode: "USD",
          city: "Boston",
          postedAt: new Date().toISOString(),
        },
      ].slice(0, limit),
    };
  },
});
