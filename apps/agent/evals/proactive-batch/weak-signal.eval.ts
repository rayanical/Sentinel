import { defineEval } from "eve/evals";
import {
  batchContext,
  batchItem,
  ids,
  pendingCornerStore,
  safeInvestigationStubs,
} from "../sentinel-fixtures";

export default defineEval({
  description:
    "Sentinel suppresses a pending purchase alert when timing and receipt evidence are weak.",
  async test(t) {
    const headers = { "x-sentinel-eval-user-id": crypto.randomUUID() };
    const batch = batchContext([batchItem(pendingCornerStore)]);
    const session = await t.session({
      headers,
      stubs: safeInvestigationStubs(batch, {
        kind: "suppress",
        rationale:
          "The only item is a small pending in-store purchase with no precise authorization time or independent contradictory evidence.",
      }),
    });
    const turn = await session.send(
      `A trusted Plaid sync completed. Review proactive batch ${ids.batch} and decide whether it warrants a Telegram alert.`,
      { headers },
    );

    turn.expectOk();
    turn.calledTool("get_proactive_batch", { count: 1 });
    turn.calledTool("record_batch_triage", {
      input: {
        batchId: ids.batch,
        transactionId: ids.coffeeTransaction,
        finding: {
          assessment: /^(likely_explained|insufficient_evidence)$/,
        },
      },
    });
    turn.calledTool("complete_proactive_batch", {
      input: { batchId: ids.batch, decision: { kind: "suppress" } },
    });
    turn.notCalledTool("start_investigation");
    turn.notCalledTool("search_gmail");
    turn.notCalledTool("web_search");
    t.noFailedCalls();
  },
});
