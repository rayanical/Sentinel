import { defineAgent } from "eve";

export default defineAgent({
  description:
    "Analyzes spending patterns, budget drift, category changes, and cash-flow pressure.",
  model: "openai/gpt-5.4-mini",
});
