import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description:
    "Sentinel calibrates missing email receipts by purchase context and corroborating evidence.",
  async test(t) {
    const turn = await t.send(
      "Explain how you would classify missing-receipt evidence in three hypothetical cases: an in-store pending purchase with uncertain inbox coverage; a completed online purchase from a merchant that normally emails receipts after broad Gmail and spam searches found nothing; and that same online case plus a travel/location conflict. Name the evidence strength for each without declaring fraud.",
    );
    turn.expectOk();
    t.check(turn.reply, includes("weak"));
    t.check(turn.reply, includes("moderate"));
    t.check(turn.reply, includes("strong"));
  },
});
