import { defineAgent } from "eve";

export default defineAgent({
  description:
    "Audits subscriptions, recurring bills, duplicate services, and price changes.",
  model: "openai/gpt-5.4-mini",
});
