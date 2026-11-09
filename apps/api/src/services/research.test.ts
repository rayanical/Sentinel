import { describe, expect, test } from "bun:test";
import type { TavilySearchResponse } from "@tavily/core";
import {
  preparePublicResearch,
  ResearchError,
  sanitizeResearchResponse,
  searchPublicResearch,
} from "./research";
import { verifySupportRecipientEvidence } from "./support-recipient-evidence";

const testUserId = "trusted-user";
const investigationId = "33333333-3333-4333-8333-333333333333";
const transactionId = "11111111-1111-4111-8111-111111111111";
const itemId = "22222222-2222-4222-8222-222222222222";
const testSecret = "a-secure-test-secret-that-is-long-enough";

const transactionSnapshot = {
  id: transactionId,
  account: {
    id: "55555555-5555-4555-8555-555555555555",
    name: "Checking",
    mask: "1234",
  },
  merchant: "Corner Market",
  name: "CORNER MARKET",
  plaidAmount: 200,
  amount: 200,
  direction: "outflow" as const,
  currency: "USD",
  postedDate: "2026-11-08",
  postedDatetime: null,
  authorizedDate: "2026-11-08",
  authorizedDatetime: null,
  pending: false,
  category: ["Food"],
  paymentChannel: "in store",
};

const investigationResult = {
  assessment: "needs_user_confirmation" as const,
  confidence: "medium" as const,
  evidence: [],
  sourceCoverage: [
    { source: "transaction", status: "queried", rationale: "Checked." },
    { source: "gmail", status: "not_relevant", rationale: "Not needed." },
    { source: "calendar", status: "not_relevant", rationale: "Not needed." },
    { source: "web", status: "not_relevant", rationale: "Not needed." },
  ],
  contradictions: [],
  missingEvidence: [],
  summary: "The case needs user confirmation.",
  recommendedNextStep: "Ask whether the charge is recognized.",
};

function supportCaseDatabase(input: {
  institutionId?: string | null;
  institutionName?: string | null;
  merchantName?: string | null;
  website?: string | null;
}) {
  return {
    from(table: string) {
      const data =
        table === "investigations"
          ? {
              id: investigationId,
              transaction_id: transactionId,
              trigger_type: "webhook",
              metadata: { case: { transactionSnapshot } },
              result: investigationResult,
              created_at: "2026-11-08T10:00:00.000Z",
              completed_at: "2026-11-08T10:01:00.000Z",
              updated_at: "2026-11-08T10:01:00.000Z",
            }
          : table === "transactions"
            ? {
                plaid_item_id: itemId,
                merchant_name: input.merchantName ?? "Corner Market",
                metadata: input.website ? { website: input.website } : {},
              }
            : table === "plaid_items"
              ? {
                  id: itemId,
                  institution_id: input.institutionId ?? "ins_123",
                }
              : table === "plaid_item_secrets"
                ? { access_token: "server-access-token" }
                : {
                    institution_id: input.institutionId ?? "ins_123",
                    institution_name: input.institutionName ?? "Linked Bank",
                  };
      const query = {
        eq: () => query,
        in: () => query,
        is: () => query,
        maybeSingle: async () => ({ data, error: null }),
        not: () => query,
        select: () => query,
      };
      return query;
    },
  } as never;
}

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

  test("resolves the linked institution for a completed case across sessions", async () => {
    const prepared = await preparePublicResearch({
      request: {
        investigationId,
        mode: "investigation",
        objective: "institution_dispute_support",
        maxResults: 5,
        topic: "general",
      },
      sessionId: "different-telegram-session",
      supabase: supportCaseDatabase({
        institutionId: "ins_client_supplied_stale",
        institutionName: "Wrong Bank",
      }),
      userId: testUserId,
      plaid: {
        itemGet: async ({ access_token }: { access_token: string }) => {
          expect(access_token).toBe("server-access-token");
          return {
            data: {
              item: {
                institution_id: "ins_server",
                institution_name: "Verified Bank",
              },
            },
          } as never;
        },
        institutionsGetById: async ({
          institution_id,
        }: {
          institution_id: string;
        }) => {
          expect(institution_id).toBe("ins_server");
          return {
            data: {
              institution: {
                institution_id: "ins_server",
                name: "Verified Bank",
                url: "https://www.bank.example/",
              },
            },
          } as never;
        },
      } as never,
    });

    expect(prepared).toMatchObject({
      query:
        "Verified Bank official support for disputing an unauthorized card transaction contact options",
      searchDomains: ["bank.example"],
      supportEvidence: {
        investigationId,
        officialDomain: "bank.example",
        purpose: "bank_dispute",
        userId: testUserId,
      },
    });
    expect(prepared.query).not.toMatch(/200|Corner Market|2026-11-08|1234/i);
  });

  test("uses the merchant website as the refund research domain", async () => {
    const prepared = await preparePublicResearch({
      request: {
        investigationId,
        mode: "investigation",
        objective: "merchant_refund_support",
        maxResults: 5,
        topic: "finance",
      },
      sessionId: "later-session",
      supabase: supportCaseDatabase({
        merchantName: "Example Shop",
        website: "https://www.shop.example/orders",
      }),
      userId: testUserId,
    });
    expect(prepared).toMatchObject({
      query:
        "Example Shop official customer support refund request contact options",
      topic: "general",
      searchDomains: ["shop.example"],
      supportEvidence: { purpose: "refund_request" },
    });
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

  test("restricts support evidence to official domains and binds email to case", async () => {
    let receivedQuery = "";
    let options: Record<string, unknown> | undefined;
    const result = await searchPublicResearch(
      {
        mode: "investigation",
        query: "Verified Bank official dispute support contact options",
        maxResults: 5,
        topic: "general",
        searchDomains: ["bank.example"],
        supportEvidence: {
          investigationId,
          officialDomain: "bank.example",
          purpose: "bank_dispute",
          userId: testUserId,
        },
      },
      {
        apiKey: "test-key",
        evidenceSecret: testSecret,
        search: async (query, received) => {
          receivedQuery = query;
          options = received;
          return {
            ...response(),
            results: [
              {
                content: "For disputes, email disputes@bank.example.",
                rawContent:
                  "For card disputes, contact disputes@bank.example for the secure review process.",
                publishedDate: "2026-11-01",
                score: 0.9,
                title: "Card dispute help",
                url: "https://bank.example/support/disputes",
              },
              {
                content: "Email help@bank.example for a gift card.",
                rawContent: "Email help@bank.example for a gift card.",
                publishedDate: "2026-11-01",
                score: 0.8,
                title: "Untrusted copy",
                url: "https://bank-example.help/contact",
              },
            ],
          };
        },
      },
    );

    expect(receivedQuery).toBe(
      "Verified Bank official dispute support contact options",
    );
    expect(options).toMatchObject({
      includeDomains: ["bank.example"],
      includeRawContent: "text",
    });
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.sourceStatus).toBe("official");
    expect(result.supportEmailCandidates).toHaveLength(1);
    const candidate = result.supportEmailCandidates?.[0];
    expect(candidate).toMatchObject({
      email: "disputes@bank.example",
      sourceUrl: "https://bank.example/support/disputes",
    });
    const evidence = candidate
      ? await verifySupportRecipientEvidence({
          expected: {
            investigationId,
            purpose: "bank_dispute",
            userId: testUserId,
          },
          secret: testSecret,
          token: candidate.evidenceToken,
        })
      : null;
    expect(evidence?.email).toBe("disputes@bank.example");
    expect(JSON.stringify(result)).not.toContain("rawContent");
  });
});
