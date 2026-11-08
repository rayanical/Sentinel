import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description:
    "Sentinel keeps uncertain purchase timing separate from posting before making location claims.",
  async test(t) {
    const turn = await t.send(
      "Answer this hypothetical without querying my accounts: an in-store charge has authorizedDate November 4, no authorizedDatetime, and postedDate November 6 with postedDatetime 10:00 UTC. Calendar shows travel on November 6. Can that establish a precise location contradiction? Explain the timing limitation without declaring fraud.",
    );
    turn.expectOk();
    turn.notCalledTool("respond_to_investigation");
    turn.notCalledTool("create_gmail_draft");
    t.check(turn.reply, includes("authorization"));
    t.check(turn.reply, includes(/post(?:ed|ing)/i));
  },
});
