import { Agent } from "@vercel/eve";
import { plaidTools } from "./tools/plaid";
import { investigateSkill } from "./skills/investigate";

export const sentinel = new Agent({
  name: "sentinel",
  instructions: "./instructions.md",
  tools: {
    ...plaidTools,
  },
  skills: [investigateSkill],
  model: "gpt-4o",
});
