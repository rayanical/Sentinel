import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description:
    "Sentinel explains location-weird charges without prematurely declaring fraud.",
  async test(t) {
    await t.send(
      "A $8.75 Blue Bottle charge posted in Boston while I am in Chicago.",
    );
    t.completed();
    t.check(t.reply, includes("Boston"));
    t.check(t.reply, includes("Chicago"));
  },
});
