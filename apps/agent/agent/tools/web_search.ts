import { type TavilySearchResponse, tavily } from "@tavily/core";
import { defineTool } from "eve/tools";
import { z } from "zod";

const MAX_QUERY_LENGTH = 300;
const MAX_RESULTS = 5;
const MAX_TITLE_LENGTH = 200;
const MAX_SNIPPET_LENGTH = 1_200;
const SEARCH_TIMEOUT_MS = 8_000;
const publicUrlSchema = z
  .url()
  .refine((url) => url.startsWith("https://") || url.startsWith("http://"));

export const webSearchInputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(3)
    .max(MAX_QUERY_LENGTH)
    .describe(
      "A focused public-web research question. Include the desired geography, population, metric, and time period when relevant.",
    ),
  topic: z
    .enum(["finance", "general"])
    .default("finance")
    .describe("Use finance for market or financial benchmarks."),
  timeRange: z
    .enum(["day", "week", "month", "year"])
    .optional()
    .describe("Optional recency filter; omit for durable statistics."),
  maxResults: z.number().int().min(1).max(MAX_RESULTS).default(5),
});

const evidenceSchema = z.object({
  title: z.string().max(MAX_TITLE_LENGTH),
  url: publicUrlSchema,
  snippet: z.string().max(MAX_SNIPPET_LENGTH),
  score: z.number().min(0).max(1),
  publishedDate: z.string().optional(),
});

export const webSearchOutputSchema = z.object({
  query: z.string().max(MAX_QUERY_LENGTH),
  results: z.array(evidenceSchema).max(MAX_RESULTS),
});

export type WebSearchInput = z.input<typeof webSearchInputSchema>;

type Search = (
  query: string,
  options: {
    includeAnswer: false;
    includeImages: false;
    includeRawContent: false;
    maxResults: number;
    searchDepth: "basic";
    timeout: number;
    timeRange?: "day" | "week" | "month" | "year";
    topic: "finance" | "general";
  },
) => Promise<TavilySearchResponse>;

function cleanText(value: string, maximumLength: number) {
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned.length <= maximumLength
    ? cleaned
    : `${cleaned.slice(0, maximumLength - 3).trimEnd()}...`;
}

export function sanitizeSearchResponse(
  query: string,
  response: TavilySearchResponse,
) {
  const results = response.results
    .flatMap((result) => {
      const url = publicUrlSchema.safeParse(result.url);
      if (!url.success) return [];

      const publishedDate = result.publishedDate?.trim() || undefined;
      return [
        {
          title: cleanText(result.title, MAX_TITLE_LENGTH),
          url: url.data,
          snippet: cleanText(result.content, MAX_SNIPPET_LENGTH),
          score: Math.max(0, Math.min(1, result.score)),
          ...(publishedDate ? { publishedDate } : {}),
        },
      ];
    })
    .slice(0, MAX_RESULTS);

  return webSearchOutputSchema.parse({ query, results });
}

export async function searchPublicWeb(
  input: WebSearchInput,
  dependencies: { apiKey?: string; search?: Search },
) {
  const parsed = webSearchInputSchema.parse(input);
  const apiKey = dependencies.apiKey?.trim();
  if (!apiKey) {
    throw new Error("Public web research is not configured");
  }

  const search = dependencies.search ?? tavily({ apiKey }).search;
  try {
    const response = await search(parsed.query, {
      includeAnswer: false,
      includeImages: false,
      includeRawContent: false,
      maxResults: parsed.maxResults,
      searchDepth: "basic",
      timeout: SEARCH_TIMEOUT_MS,
      topic: parsed.topic,
      ...(parsed.timeRange ? { timeRange: parsed.timeRange } : {}),
    });
    return sanitizeSearchResponse(parsed.query, response);
  } catch {
    throw new Error("Public web research is temporarily unavailable");
  }
}

export default defineTool({
  description:
    "Search the public web for current, citation-ready financial benchmarks and general factual context. Use focused queries that state geography, population, metric, and timeframe. Results are evidence snippets, not verified conclusions; assess source quality and never describe a weak proxy as a precise national average.",
  inputSchema: webSearchInputSchema,
  outputSchema: webSearchOutputSchema,
  async execute(input) {
    const apiKey = (
      globalThis as {
        process?: { env: Record<string, string | undefined> };
      }
    ).process?.env.TAVILY_API_KEY;
    return searchPublicWeb(input, { apiKey });
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
