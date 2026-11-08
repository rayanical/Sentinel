import { defineEval } from "eve/evals";
import { ids } from "../sentinel-fixtures";

export default defineEval({
  description:
    "Sentinel reports persisted proactive progress without starting or waiting for work.",
  async test(t) {
    const headers = { "x-sentinel-eval-user-id": crypto.randomUUID() };
    const session = await t.session({
      headers,
      stubs: [
        {
          id: "current-status",
          tool: "get_proactive_investigation_status",
          outcome: {
            response: {
              batches: [
                {
                  batchId: ids.batch,
                  createdAt: "2026-11-08T20:00:00Z",
                  status: "running",
                  deliveryStatus: "pending",
                  totalItems: 2,
                  completedItems: 1,
                  findings: [
                    {
                      transactionId: ids.walmartTransaction,
                      merchant: "Walmart",
                      name: "WALMART SUPERCENTER",
                      amount: 200,
                      currency: "USD",
                      status: "investigating",
                      assessment: null,
                      summary: null,
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
    });
    const turn = await session.send(
      "Is the Walmart alert still being checked?",
      {
        headers,
      },
    );

    turn.expectOk();
    turn.calledTool("get_proactive_investigation_status", { count: 1 });
    turn.notCalledTool("start_investigation");
    turn.notCalledTool("get_proactive_batch");
    turn.messageIncludes(/investigat|check/i);
    t.noFailedCalls();
  },
});
