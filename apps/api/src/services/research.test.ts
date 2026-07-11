import { describe, expect, test } from "bun:test";
import type { TavilySearchResponse } from "@tavily/core";
import {
  preparePublicResearch,
  ResearchError,
  sanitizeResearchResponse,
  searchPublicResearch,
} from "./research";

function queryResult(data: unknown, error: unknown = null) {
  const query = {
    eq: () => query,
    is: () => query,
    limit: () => query,
    maybeSingle: async () => ({ data, error }),
    select: () => query,
  };
  return query;
}

function response(): TavilySearchResponse {
  return {
    images: [],
    query: "public query",
    requestId: "request-1",
    responseTime: 0.1,
    results: [
      {
        content: `Useful public evidence ${"x".repeat(2_000)}`,
        publishedDate: "2026-01-01",
        rawContent: "full raw page",
        score: 4,
        title: `Official merchant page ${"y".repeat(300)}`,
        url: "https://example.com/about",
      },
    ],
  };
}

describe("public research preparation", () => {
  test("constructs investigation queries from normalized merchant only", async () => {
    const supabase = {
      from: (table: string) =>
        table === "investigations"
          ? queryResult({
              id: "investigation-id",
              transaction_id: "transaction-id",
            })
          : queryResult({ merchant_name: "Amazon Marketplace" }),
    } as never;
    const prepared = await preparePublicResearch({
      request: {
        investigationId: crypto.randomUUID(),
        mode: "investigation",
        objective: "billing_conventions",
        maxResults: 5,
        topic: "general",
      },
      sessionId: "trusted-session",
      supabase,
      userId: "trusted-user",
    });

    expect(prepared.query).toBe(
      "Amazon Marketplace official billing descriptor charge naming",
    );
    expect(prepared.query).not.toMatch(/transaction-id|amount|date|account/i);
  });

  test("keeps standalone general research independent of prior investigations", async () => {
    const supabase = {
      from: () => queryResult({ id: "active-investigation" }),
    } as never;
    const prepared = await preparePublicResearch({
      request: {
        mode: "general",
        progressMessage: "I’m checking that EU change.",
        query: "private descriptor 84.73",
        maxResults: 5,
        topic: "general",
      },
      sessionId: "trusted-session",
      supabase,
      userId: "trusted-user",
    });
    expect(prepared.query).toBe("private descriptor 84.73");
  });

  test("rejects opaque merchant identifiers as public context", async () => {
    const supabase = {
      from: (table: string) =>
        table === "investigations"
          ? queryResult({ transaction_id: "transaction-id" })
          : queryResult({ merchant_name: "NAXGIXDQX" }),
    } as never;
    await expect(
      preparePublicResearch({
        request: {
          investigationId: crypto.randomUUID(),
          mode: "investigation",
          objective: "merchant_legitimacy",
          maxResults: 5,
          topic: "general",
        },
        sessionId: "trusted-session",
        supabase,
        userId: "trusted-user",
      }),
    ).rejects.toBeInstanceOf(ResearchError);
  });
});

describe("Hono-owned Tavily execution", () => {
  test("owns provider options and returns bounded evidence", async () => {
    let options: Record<string, unknown> | undefined;
    const result = await searchPublicResearch(
      {
        maxResults: 2,
        mode: "general",
        progressMessage: "I’m checking that benchmark.",
        query: "US household spending benchmark",
        timeRange: "year",
        topic: "finance",
      },
      {
        apiKey: "test-key",
        search: async (_query, received) => {
          options = received;
          return response();
        },
      },
    );
    expect(options).toMatchObject({
      includeAnswer: false,
      includeImages: false,
      includeRawContent: false,
      maxResults: 2,
      searchDepth: "basic",
      timeRange: "year",
      topic: "finance",
    });
    expect(result.results[0]?.snippet.length).toBeLessThanOrEqual(1_200);
    expect(result.results[0]).not.toHaveProperty("rawContent");
  });

  test("drops invalid public URLs", () => {
    const provider = response();
    provider.results[0] = {
      content: "bad",
      publishedDate: "",
      score: 0.5,
      title: "bad",
      url: "javascript:alert(1)",
    };
    expect(
      sanitizeResearchResponse("general", "public query", provider).results,
    ).toEqual([]);
  });
});
