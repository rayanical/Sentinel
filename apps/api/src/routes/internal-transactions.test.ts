import { afterEach, describe, expect, test } from "bun:test";
import { signAgentToken } from "@sentinel/core";
import type { TransactionQueryResult } from "@sentinel/schemas";
import type { queryTransactions } from "../services/transaction-query";
import {
  createInternalTransactionRoutes,
  createTransactionRateLimiter,
} from "./internal-transactions";

const secret = "a-secure-test-secret-that-is-long-enough";
const originalSecret = process.env.SENTINEL_AGENT_AUTH_SECRET;

afterEach(() => {
  if (originalSecret === undefined)
    delete process.env.SENTINEL_AGENT_AUTH_SECRET;
  else process.env.SENTINEL_AGENT_AUTH_SECRET = originalSecret;
});

function harness(
  queryResult: TransactionQueryResult | Error,
  options?: {
    query?: (
      input: Parameters<typeof queryTransactions>[0],
    ) => Promise<TransactionQueryResult>;
    timeoutMs?: number;
  },
) {
  const auditLogs: Array<Record<string, unknown>> = [];
  const queryCalls: Array<Record<string, unknown>> = [];
  const app = createInternalTransactionRoutes({
    createSupabase: () =>
      ({
        from: (table: string) => {
          if (table !== "audit_logs")
            throw new Error(`Unexpected table ${table}`);
          return {
            insert: async (value: Record<string, unknown>) => {
              auditLogs.push(value);
              return { error: null };
            },
          };
        },
      }) as never,
    query:
      options?.query ??
      (async (input) => {
        queryCalls.push(input as unknown as Record<string, unknown>);
        if (queryResult instanceof Error) throw queryResult;
        return queryResult;
      }),
    timeoutMs: options?.timeoutMs,
  });
  return { app, auditLogs, queryCalls };
}

async function authorization(userId: string) {
  const token = await signAgentToken(
    { audience: "sentinel-api", issuer: "sentinel-eve", userId },
    secret,
  );
  return `Bearer ${token}`;
}

describe("internal transaction query route", () => {
  test("binds the verified token identity and audits success", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const userId = "00000000-0000-4000-8000-000000000001";
    const result: TransactionQueryResult = {
      page: { hasMore: false, returned: 0 },
      records: [],
      summary: { currency: null, humanLabel: "0 matching transactions" },
    };
    const testHarness = harness(result);
    const response = await testHarness.app.request("/query", {
      body: JSON.stringify({
        cursor: "private-cursor-value",
        filters: {
          accountIds: ["00000000-0000-4000-8000-000000000010"],
          amount: { maximum: 900, minimum: 25 },
          categories: ["PRIVATE_CATEGORY"],
          dateRange: { from: "2026-05-01", to: "2026-05-31" },
          direction: "outflow",
          merchant: "Private Merchant",
          paymentChannels: ["private-channel"],
          pending: false,
        },
        limit: 20,
        operation: "list",
        userId: "attacker-selected-user",
      }),
      headers: {
        Authorization: await authorization(userId),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "eve-session-success",
      },
      method: "POST",
    });

    expect(response.status).toBe(200);
    expect(testHarness.queryCalls[0]?.userId).toBe(userId);
    expect(testHarness.auditLogs.map((log) => log.action)).toEqual([
      "agent.tool.query_transactions.started",
      "agent.tool.query_transactions.completed",
    ]);
    expect(testHarness.auditLogs.every((log) => log.user_id === userId)).toBe(
      true,
    );
    const started = testHarness.auditLogs.find(
      (log) => log.action === "agent.tool.query_transactions.started",
    );
    expect(started?.metadata).toEqual({
      query: {
        accountCount: 1,
        aggregate: null,
        filterKeys: [
          "accountIds",
          "amount",
          "categories",
          "dateRange",
          "direction",
          "merchant",
          "paymentChannels",
          "pending",
        ],
        hasCursor: true,
        limit: 20,
        operation: "list",
        sort: null,
      },
      sessionId: "eve-session-success",
    });
    expect(JSON.stringify(started)).not.toMatch(
      /00000000-0000-4000-8000-000000000010|private-cursor-value|Private Merchant|PRIVATE_CATEGORY|private-channel|2026-05-01|2026-05-31|900|25/,
    );
  });

  test("rejects invalid service auth before querying", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const testHarness = harness(new Error("must not run"));
    const response = await testHarness.app.request("/query", {
      body: JSON.stringify({ filters: {}, operation: "list" }),
      headers: {
        Authorization: "Bearer invalid",
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(response.status).toBe(401);
    expect(testHarness.queryCalls).toHaveLength(0);
    expect(testHarness.auditLogs).toHaveLength(0);
  });

  test("audits safe failure metadata", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const userId = "00000000-0000-4000-8000-000000000002";
    const testHarness = harness(
      new Error("database unavailable with secret row data"),
    );
    const response = await testHarness.app.request("/query", {
      body: JSON.stringify({
        aggregate: { metrics: ["total", "count"], groupBy: "merchant" },
        filters: {
          accountIds: ["00000000-0000-4000-8000-000000000020"],
          amount: { minimum: 777 },
          categories: ["FAILURE_CATEGORY"],
          dateRange: { preset: "last_month" },
          merchant: "Failure Merchant",
          paymentChannels: ["failure-channel"],
        },
        operation: "aggregate",
        sort: { direction: "descending", field: "amount" },
      }),
      headers: {
        Authorization: await authorization(userId),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "eve-session-failure",
      },
      method: "POST",
    });

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "transaction_query_failed",
      message: "Transaction query could not be completed",
    });
    expect(testHarness.auditLogs.map((log) => log.action)).toEqual([
      "agent.tool.query_transactions.started",
      "agent.tool.query_transactions.failed",
    ]);
    expect(JSON.stringify(testHarness.auditLogs)).not.toContain(
      "secret row data",
    );
    const failed = testHarness.auditLogs.find(
      (log) => log.action === "agent.tool.query_transactions.failed",
    );
    expect(failed?.metadata).toMatchObject({
      query: {
        accountCount: 1,
        aggregate: { metrics: ["total", "count"], groupBy: "merchant" },
        filterKeys: [
          "accountIds",
          "amount",
          "categories",
          "dateRange",
          "merchant",
          "paymentChannels",
        ],
        hasCursor: false,
        limit: 20,
        operation: "aggregate",
        sort: { direction: "descending", field: "amount" },
      },
    });
    expect(JSON.stringify(failed)).not.toMatch(
      /00000000-0000-4000-8000-000000000020|Failure Merchant|FAILURE_CATEGORY|failure-channel|last_month|777/,
    );
  });

  test("aborts the database operation when the response timeout expires", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const userId = "00000000-0000-4000-8000-000000000003";
    let aborted = false;
    const testHarness = harness(new Error("unused"), {
      query: (input) =>
        new Promise((_, reject) => {
          input.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(input.signal?.reason);
          });
        }),
      timeoutMs: 5,
    });
    const response = await testHarness.app.request("/query", {
      body: JSON.stringify({ filters: {}, operation: "list" }),
      headers: {
        Authorization: await authorization(userId),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "eve-session-timeout",
      },
      method: "POST",
    });
    expect(response.status).toBe(504);
    expect(aborted).toBe(true);
  });
});

describe("transaction query rate limiter", () => {
  test("prunes expired keys and stays within its hard bucket bound", () => {
    const limiter = createTransactionRateLimiter({
      maxBuckets: 3,
      maxRequests: 2,
      windowMs: 10,
    });
    expect(limiter.take("a", 0)).toBe(true);
    expect(limiter.take("b", 0)).toBe(true);
    expect(limiter.take("c", 0)).toBe(true);
    expect(limiter.take("d", 5)).toBe(true);
    expect(limiter.size()).toBe(3);
    expect(limiter.take("fresh", 16)).toBe(true);
    expect(limiter.size()).toBe(1);
    expect(limiter.take("fresh", 16)).toBe(true);
    expect(limiter.take("fresh", 16)).toBe(false);
  });
});
