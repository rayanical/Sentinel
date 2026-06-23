import { defineAgent } from "eve";

export default defineAgent({
  description:
    "Investigates merchant legitimacy, aliases, location mismatches, and charge descriptors.",
  model: "openai/gpt-5.4-mini",
});
