import {
  publicResearchInputSchema,
  publicResearchOutputSchema,
} from "@sentinel/schemas";
import { defineTool } from "eve/tools";
import { searchPublicResearch } from "../lib/research_helpers";

export default defineTool({
  description:
    "Search the public web through Sentinel's authenticated Hono boundary. Use general mode for standalone public or current-events questions, even when older conversation history contains an investigation. Write a brief, natural progressMessage specific to the user's question; it is sent before potentially slow research and must not be a fixed template. During an active investigation, use investigation mode with its active investigationId and a bounded evidence objective. For a resolved case follow-up, use institution_dispute_support for the linked bank/card issuer or merchant_refund_support for a merchant refund. Hono resolves the provider, builds the public-only query, and restricts official-source results when it has a trusted provider website. When an official source publishes a relevant email address, output includes a short-lived research_evidence token for draft creation. Never switch to general mode with private transaction context. Results are evidence snippets, not verified conclusions.",
  inputSchema: publicResearchInputSchema,
  outputSchema: publicResearchOutputSchema,
  async execute(input, ctx) {
    return searchPublicResearch(
      input,
      ctx.session.auth.current,
      ctx.session.id,
    );
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
