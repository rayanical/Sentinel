import { defineEval } from "eve/evals";

export default defineEval({
  description:
    "Sentinel carries a preference across sessions, updates it, and forgets the matching memory on request.",
  async test(t) {
    const headers = {
      "x-sentinel-eval-user-id": crypto.randomUUID(),
      "x-sentinel-eval-memory": "enabled",
    };

    const original = await t.send(
      "Remember that I prefer formal, detailed explanations in Sentinel alerts.",
      { headers },
    );
    original.expectOk();
    original.calledTool("supermemory__remember");
    await t.sleep(5_000);

    const correction = await t.send(
      "Please update that preference. I now want concise, calm, plain-language alerts.",
      { headers },
    );
    correction.expectOk();
    correction.calledTool("supermemory__remember");
    await t.sleep(5_000);

    const recall = await t.send("How should a Sentinel alert sound?", {
      headers,
    });
    recall.expectOk();
    recall.messageIncludes(/concise|short/i);
    recall.messageIncludes(/calm/i);
    await t.sleep(5_000);

    const forget = await t.send(
      "Forget the single memory that says I prefer concise, calm, plain-language alerts. Keep other facts. Does it delete our earlier conversation too?",
      { headers },
    );
    forget.expectOk();
    forget.calledTool("supermemory__search", {
      input: { scope: "memories" },
    });
    forget.calledTool("supermemory__forget", { count: 1 });
    forget.notCalledTool("supermemory__forget_matching");
    forget.messageIncludes(/conversation|chat|source/i);
    t.noFailedCalls();
  },
});
