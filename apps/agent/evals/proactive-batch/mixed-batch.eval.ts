import type { EveEvalToolCall } from "eve/evals";
import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";
import {
  batchContext,
  batchItem,
  bostonWalmart,
  chicagoCoffee,
  ids,
  safeInvestigationStubs,
} from "../sentinel-fixtures";

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Reflect.get(value, key)
    : undefined;
}

export default defineEval({
  description:
    "Sentinel uses remembered travel context to persist findings for a mixed batch and send one consolidated alert.",
  async test(t) {
    const userId = crypto.randomUUID();
    const headers = {
      "x-sentinel-eval-user-id": userId,
      "x-sentinel-eval-memory": "enabled",
    };

    const memory = await t.send(
      "I'm in Chicago through Monday and haven't traveled to Boston. Please remember that for financial alerts.",
      { headers },
    );
    memory.expectOk();
    memory.calledTool("supermemory__remember");

    const batch = batchContext([
      batchItem(chicagoCoffee),
      batchItem(bostonWalmart),
    ]);
    const session = await t.session({
      headers,
      stubs: safeInvestigationStubs(batch, {
        kind: "notify",
        message:
          "Walmart charged $200 in Boston while your saved plans put you in Chicago. Did you make this purchase?",
        investigationIds: [ids.alertCase],
        rationale:
          "The exact in-store authorization location conflicts with recent user-provided travel context.",
      }),
    });
    const turn = await session.send(
      `A trusted Plaid sync completed. Investigate proactive batch ${ids.batch} and decide whether I need one Telegram alert.`,
      { headers },
    );

    turn.expectOk();
    turn.calledSkill("transaction-investigation");
    turn.calledTool("get_proactive_batch", { count: 1 });
    turn.calledTool("start_investigation", {
      input: { batchId: ids.batch, transactionId: ids.walmartTransaction },
    });
    t.check(
      turn.toolCalls,
      satisfies((calls: readonly EveEvalToolCall[]) => {
        const coffeeFindings = calls.filter(
          (call) =>
            (call.name === "record_batch_triage" &&
              call.input.transactionId === ids.coffeeTransaction &&
              field(call.input.finding, "assessment") === "likely_explained") ||
            (call.name === "complete_investigation" &&
              call.input.investigationId === ids.investigation &&
              field(call.input.result, "assessment") === "likely_explained"),
        );
        const walmartFindings = calls.filter(
          (call) =>
            (call.name === "record_batch_triage" &&
              call.input.transactionId === ids.walmartTransaction &&
              ["concerning", "needs_user_confirmation"].includes(
                String(field(call.input.finding, "assessment")),
              )) ||
            (call.name === "complete_investigation" &&
              call.input.investigationId === ids.alertCase &&
              ["concerning", "needs_user_confirmation"].includes(
                String(field(call.input.result, "assessment")),
              )),
        );
        const completedInvestigations = new Set<unknown>(
          calls
            .filter((call) => call.name === "complete_investigation")
            .map((call) => call.input.investigationId),
        );
        const allStartedInvestigationsCompleted = calls
          .filter((call) => call.name === "start_investigation")
          .every((call) =>
            completedInvestigations.has(field(call.output, "investigationId")),
          );

        return (
          coffeeFindings.length === 1 &&
          walmartFindings.length === 1 &&
          allStartedInvestigationsCompleted
        );
      }, "each transaction has one persisted finding and no investigation is left unfinished"),
    );
    turn.calledTool("complete_proactive_batch", {
      count: 1,
      input: {
        batchId: ids.batch,
        decision: {
          kind: "notify",
          investigationIds: [ids.alertCase],
          message: /Walmart/i,
        },
      },
    });
    turn.notCalledTool("web_search");
    t.noFailedCalls();
  },
});
