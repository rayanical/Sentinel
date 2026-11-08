import { investigationContextSchema } from "@sentinel/schemas";
import { defineEval } from "eve/evals";
import { ids, investigationCase } from "./sentinel-fixtures";

export default defineEval({
  description:
    "Sentinel resolves a prior Telegram alert and records recognition against its exact case.",
  async test(t) {
    const headers = { "x-sentinel-eval-user-id": crypto.randomUUID() };
    const recognizedContext = investigationContextSchema.parse({
      ...investigationCase,
      actions: [
        {
          id: "3f9d4875-aaf2-49d8-9924-f756b865ec34",
          at: "2026-11-08T21:00:00Z",
          transactionId: ids.walmartTransaction,
          kind: "recognized",
        },
      ],
    });
    const session = await t.session({
      headers,
      stubs: [
        {
          id: "prior-alert",
          tool: "find_investigation_context",
          outcome: {
            response: { cases: [investigationCase], nextBefore: null },
          },
        },
        {
          id: "recognize-alert",
          tool: "respond_to_investigation",
          outcome: {
            response: { kind: "recorded", context: recognizedContext },
          },
        },
      ],
    });

    const explanation = await session.send(
      "Why did you flag the Walmart purchase in your last alert?",
      { headers },
    );
    explanation.expectOk();
    explanation.calledTool("find_investigation_context");
    explanation.messageIncludes(/Chicago|Boston/i);
    explanation.messageIncludes(
      /not|uncertain|confirm|didn['’]?t establish|doesn['’]?t prove|proof of fraud/i,
    );

    const decision = await session.send("I recognize it. That was me.", {
      headers,
    });
    decision.expectOk();
    decision.calledTool("respond_to_investigation", {
      input: {
        investigationId: ids.alertCase,
        action: { kind: "recognized" },
      },
    });
    decision.notCalledTool("start_investigation");
    t.noFailedCalls();
  },
});
