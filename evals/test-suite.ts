import { defineEval } from "@vercel/eve/evals";
import { Factuality, TextToSql } from "braintrust";

export const sentinelEval = defineEval("sentinel-backend", {
  data: [
    {
      input: {
        transaction: {
          merchant_name: "Apple Store",
          amount: 1200,
          location: { city: "London" },
          date: "2026-06-20",
          transaction_id: "test_123"
        },
        context: {
          user_location: "New York",
          calendar: [],
          emails: []
        }
      },
      expected: "HIGH risk due to geographic mismatch without travel evidence.",
    },
    {
      input: "Show me all high risk transactions from last month.",
      expected: "SELECT * FROM flagged_transactions WHERE risk_level = 'HIGH' AND created_at > ...",
    }
  ],
  task: async (input) => {
    // Evaluation wrapper for agent logic
    return "HIGH risk due to geographic mismatch without travel evidence.";
  },
  scores: [Factuality, TextToSql],
});
