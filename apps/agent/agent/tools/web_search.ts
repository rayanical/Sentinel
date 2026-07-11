import {
  publicResearchInputSchema,
  publicResearchOutputSchema,
} from "@sentinel/schemas";
import { defineTool } from "eve/tools";
import { searchPublicResearch } from "../lib/research_helpers";

export default defineTool({
  description:
    "Search the public web through Sentinel's authenticated Hono boundary. Use general mode for standalone public or current-events questions, even when older conversation history contains an investigation. Write a brief, natural progressMessage specific to the user's question; it is sent before potentially slow research and must not be a fixed template. During an investigation started for the current request, use investigation mode with its active investigationId and a bounded objective; Hono constructs the privacy-safe query and start_investigation already handles progress. If investigation research is unavailable or lacks a privacy-safe merchant, do not retry it or switch to general mode with private context; continue with other evidence. Results are evidence snippets, not verified conclusions.",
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
