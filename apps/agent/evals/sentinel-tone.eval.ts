import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description:
    "Sentinel explains location-weird charges without prematurely declaring fraud.",
  async test(t) {
    const turn = await t.send(
      "A $8.75 Blue Bottle charge posted in Boston while I am in Chicago.",
    );
    turn.expectOk();
    t.check(turn.reply, includes("Boston"));
    t.check(turn.reply, includes("Chicago"));
  },
});
