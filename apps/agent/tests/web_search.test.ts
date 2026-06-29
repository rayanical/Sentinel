import { describe, expect, test } from "bun:test";
import type { TavilySearchResponse } from "@tavily/core";
import {
  sanitizeSearchResponse,
  searchPublicWeb,
  webSearchInputSchema,
} from "../agent/tools/web_search";

function response(
  results: TavilySearchResponse["results"],
): TavilySearchResponse {
  return {
    images: [],
    query: "benchmark",
    requestId: "request-1",
    responseTime: 0.1,
    results,
  };
}

describe("web search validation", () => {
  test("bounds query length and result count", () => {
    expect(() =>
      webSearchInputSchema.parse({ query: "x".repeat(301) }),
    ).toThrow();
    expect(() =>
      webSearchInputSchema.parse({ maxResults: 6, query: "valid query" }),
    ).toThrow();
  });
});

describe("sanitizeSearchResponse", () => {
  test("returns bounded citation evidence without raw fields", () => {
    const output = sanitizeSearchResponse(
      "US weekly consumer spending benchmark",
      response([
        {
          content: `  useful\n\n evidence ${"x".repeat(2_000)}  `,
          publishedDate: "2026-01-02",
          rawContent: "private full page body",
          score: 4,
          title: ` Source   title ${"y".repeat(300)}`,
          url: "https://example.gov/report",
        },
        {
          content: "bad URL",
          publishedDate: "",
          score: 0.4,
          title: "Invalid",
          url: "javascript:alert(1)",
        },
      ]),
    );

    expect(output.results).toHaveLength(1);
    expect(output.results[0]?.snippet.length).toBeLessThanOrEqual(1_200);
    expect(output.results[0]?.title.length).toBeLessThanOrEqual(200);
    expect(output.results[0]?.score).toBe(1);
    expect(output.results[0]).not.toHaveProperty("rawContent");
  });
});

describe("searchPublicWeb", () => {
  test("requires an explicitly configured API key", async () => {
    await expect(
      searchPublicWeb({ query: "US consumer spending" }, {}),
    ).rejects.toThrow("Public web research is not configured");
  });

  test("owns safe Tavily options and returns sanitized evidence", async () => {
    let options: Record<string, unknown> | undefined;
    const output = await searchPublicWeb(
      {
        maxResults: 2,
        query: "US weekly household spending benchmark",
        timeRange: "year",
        topic: "finance",
      },
      {
        apiKey: "test-key",
        search: async (_query, receivedOptions) => {
          options = receivedOptions;
          return response([
            {
              content: "A concise benchmark.",
              publishedDate: "2025-12-01",
              score: 0.8,
              title: "Official report",
              url: "https://example.gov/report",
            },
          ]);
        },
      },
    );

    expect(options).toEqual({
      includeAnswer: false,
      includeImages: false,
      includeRawContent: false,
      maxResults: 2,
      searchDepth: "basic",
      timeRange: "year",
      timeout: 8_000,
      topic: "finance",
    });
    expect(output.results[0]?.url).toBe("https://example.gov/report");
  });

  test("hides Tavily failures behind a safe error", async () => {
    await expect(
      searchPublicWeb(
        { query: "US consumer spending" },
        {
          apiKey: "test-key",
          search: async () => {
            throw new Error("secret upstream details");
          },
        },
      ),
    ).rejects.toThrow("Public web research is temporarily unavailable");
  });
});
