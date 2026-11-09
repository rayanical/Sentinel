import { describe, expect, test } from "bun:test";
import type { Json } from "@sentinel/db";
import {
  classifyHistoryCoverage,
  queryTransactions,
  resolveDateRange,
  walletFilterInfo,
} from "./transaction-query";

const userA = "00000000-0000-4000-8000-000000000001";
const cursorSecret = "a-secure-test-secret-that-is-long-enough";

test("history coverage distinguishes loading, unknown, and outside the requested window", () => {
  const item = {
    institution: "Bank",
    requestedFrom: "2026-08-11",
    historicalReady: true,
    initialReady: true,
    lastSyncedAt: "2026-11-09T00:00:00Z",
    connectionStatus: "active",
  };
  const period = { from: "2026-05-01", to: "2026-05-31" };
  expect(classifyHistoryCoverage({ items: [item] }, period).status).toBe(
    "outside_requested_history",
  );
  expect(
    classifyHistoryCoverage(
      { items: [{ ...item, historicalReady: false }] },
      period,
    ).status,
  ).toBe("loading");
  expect(
    classifyHistoryCoverage(
      { items: [{ ...item, requestedFrom: null }] },
      period,
    ).status,
  ).toBe("unknown");
  expect(
    classifyHistoryCoverage(
      {
        items: [item, { ...item, institution: "Other", historicalReady: null }],
      },
      period,
    ).status,
  ).toBe("unknown");
  expect(
    classifyHistoryCoverage(
      { items: [item] },
      { from: "2026-09-01", to: "2026-09-30" },
    ).status,
  ).toBe("within_requested_window_unverified");
});

test("bank-specific filters explicitly report that unmatched Wallet purchases were excluded", () => {
  expect(walletFilterInfo({ merchant: "Coffee" })).toEqual({
    included: true,
    unsupportedFilters: [],
  });
  expect(walletFilterInfo({ pending: false, categories: ["FOOD"] })).toEqual({
    included: false,
    unsupportedFilters: ["categories", "pending"],
  });
});

function listRow(input: Partial<Record<string, unknown>> = {}) {
  return {
    accountId: "00000000-0000-4000-8000-000000000010",
    accountMask: "1234",
    accountName: "Checking",
    amount: 28.34,
    category: "FOOD_AND_DRINK",
    city: "Chicago",
    country: "US",
    currency: "USD",
    date: "2026-06-15",
    datetime: "2026-06-15T12:00:00.000Z",
    direction: "outflow",
    id: "00000000-0000-4000-8000-000000000101",
    merchant: "Blue Bottle",
    name: "BLUE BOTTLE",
    paymentChannel: "in store",
    pending: false,
    region: "IL",
    sortValue: "2026-06-15",
    ...input,
  };
}

function fakeSupabase(
  responses: Json[],
  timezone: string | null = "UTC",
  coverage: Json = { items: [] },
) {
  const rpcCalls: Array<{
    args: { p_query: Json; p_user_id: string };
    name: string;
  }> = [];
  let responseIndex = 0;
  const abortSignals: AbortSignal[] = [];
  return {
    client: {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { timezone }, error: null }),
          }),
        }),
      }),
      rpc: (name: string, args: { p_query: Json; p_user_id: string }) => {
        if (name === "transaction_history_coverage")
          return Promise.resolve({ data: coverage, error: null });
        rpcCalls.push({ args, name });
        const result = Promise.resolve({
          data: responses[responseIndex++] ?? { rows: [] },
          error: null,
        });
        return Object.assign(result, {
          abortSignal(signal: AbortSignal) {
            abortSignals.push(signal);
            return result;
          },
        });
      },
    } as never,
    abortSignals,
    rpcCalls,
  };
}

describe("queryTransactions RPC boundary", () => {
  test("returns a Wallet-only observation without inventing bank fields", async () => {
    const fake = fakeSupabase([
      {
        rows: [
          listRow({
            source: "wallet",
            accountId: null,
            accountName: null,
            accountMask: null,
            category: null,
            pending: null,
            walletEventId: "00000000-0000-4000-8000-000000000101",
            walletMatchStatus: "unmatched",
            walletOccurredAt: "2026-06-15T12:00:00+00:00",
          }),
        ],
      },
    ]);
    const result = await queryTransactions({
      cursorSecret,
      query: { operation: "list", filters: {}, limit: 20 },
      supabase: fake.client,
      userId: userA,
    });
    expect(result.records?.[0]).toMatchObject({
      source: "wallet",
      account: null,
      category: null,
      pending: null,
      walletEvidence: {
        matchStatus: "unmatched",
        occurredAt: "2026-06-15T12:00:00.000Z",
      },
    });
    expect(result.walletFilter?.included).toBe(true);
  });
  test("reports incomplete history alongside a bank-only spending total", async () => {
    const fake = fakeSupabase([{ rows: [] }], "UTC", {
      items: [
        {
          institution: "Bank",
          requestedFrom: "2026-08-11",
          historicalReady: true,
          initialReady: true,
          lastSyncedAt: "2026-11-09T00:00:00Z",
          connectionStatus: "active",
        },
      ],
    });
    const result = await queryTransactions({
      cursorSecret,
      now: new Date("2026-11-09T12:00:00Z"),
      query: {
        operation: "aggregate",
        filters: { dateRange: { from: "2026-05-01", to: "2026-05-31" } },
        aggregate: { metrics: ["total"] },
        limit: 20,
      },
      supabase: fake.client,
      userId: userA,
    });
    expect(result.coverage?.status).toBe("outside_requested_history");
  });
  test("returns exact server-computed cash flow without model arithmetic", async () => {
    const fake = fakeSupabase([
      {
        rows: [
          {
            currency: "USD",
            display: {
              grossMovement: "6619.61",
              net: "3477.52",
              received: "5048.57",
              spent: "1571.05",
            },
            grossMovement: "6619.6133",
            net: "3477.5187",
            received: "5048.566",
            spent: "1571.0473",
          },
        ],
      },
    ]);
    const result = await queryTransactions({
      cursorSecret,
      now: new Date("2026-07-10T19:00:00Z"),
      query: {
        filters: { dateRange: { preset: "this_week" } },
        limit: 20,
        operation: "cash_flow",
      },
      supabase: fake.client,
      userId: userA,
    });

    expect(fake.rpcCalls[0]).toMatchObject({
      args: {
        p_query: {
          filters: { from: "2026-07-06", to: "2026-07-10" },
          limit: 20,
          operation: "cash_flow",
          sort: undefined,
        },
        p_user_id: userA,
      },
      name: "query_transaction_cash_flow_private",
    });
    expect(result.cashFlow?.[0]).toEqual({
      currency: "USD",
      display: {
        grossMovement: "6619.61",
        net: "3477.52",
        received: "5048.57",
        spent: "1571.05",
      },
      grossMovement: "6619.6133",
      net: "3477.5187",
      received: "5048.566",
      spent: "1571.0473",
    });
  });

  test("binds identity outside model input and sends only the private typed RPC contract", async () => {
    const fake = fakeSupabase([{ rows: [listRow()] }]);
    const controller = new AbortController();
    const result = await queryTransactions({
      cursorSecret,
      now: new Date("2026-06-27T12:00:00Z"),
      query: {
        filters: {
          amount: { maximum: 100, minimum: 10 },
          direction: "outflow",
          merchant: "Bottle",
        },
        limit: 20,
        operation: "list",
      },
      signal: controller.signal,
      supabase: fake.client,
      userId: userA,
    });

    expect(fake.rpcCalls).toHaveLength(1);
    expect(fake.abortSignals).toEqual([controller.signal]);
    expect(fake.rpcCalls[0]).toMatchObject({
      args: {
        p_query: {
          filters: {
            amount: { maximum: 100, minimum: 10 },
            direction: "outflow",
            merchant: "Bottle",
          },
          limit: 20,
          operation: "list",
          sort: { direction: "descending", field: "date" },
        },
        p_user_id: userA,
      },
      name: "query_purchases_private",
    });
    expect(result.records?.[0]).toMatchObject({
      amount: 28.34,
      category: "FOOD_AND_DRINK",
      direction: "outflow",
    });
    expect(JSON.stringify(result)).not.toContain("sortValue");
    expect(JSON.stringify(result)).not.toContain("metadata");
  });

  test("keeps mixed-currency aggregates separate and retains account identity", async () => {
    const accountA = "00000000-0000-4000-8000-000000000010";
    const accountB = "00000000-0000-4000-8000-000000000011";
    const fake = fakeSupabase([
      {
        rows: [
          {
            account: { id: accountA, mask: "1111", name: "Checking" },
            average: 0.15,
            count: 2,
            currency: "USD",
            group: accountA,
            maximum: 0.2,
            minimum: 0.1,
            total: 0.3,
          },
          {
            account: { id: accountB, mask: "2222", name: "Checking" },
            average: 5,
            count: 1,
            currency: "EUR",
            group: accountB,
            maximum: 5,
            minimum: 5,
            total: 5,
          },
        ],
      },
    ]);
    const result = await queryTransactions({
      cursorSecret,
      now: new Date("2026-06-27T12:00:00Z"),
      query: {
        aggregate: { groupBy: "account", metrics: ["total", "count"] },
        filters: {},
        limit: 20,
        operation: "aggregate",
      },
      supabase: fake.client,
      userId: userA,
    });

    expect(result.summary.currency).toBeNull();
    expect(result.aggregates).toEqual([
      {
        account: { id: accountA, mask: "1111", name: "Checking" },
        count: 2,
        currency: "USD",
        group: accountA,
        total: 0.3,
      },
      {
        account: { id: accountB, mask: "2222", name: "Checking" },
        count: 1,
        currency: "EUR",
        group: accountB,
        total: 5,
      },
    ]);
  });

  test("hard-caps aggregate groups and reports whether more exist", async () => {
    const rows = Array.from({ length: 101 }, (_, index) => ({
      account: null,
      average: 1,
      count: 1,
      currency: "USD",
      group: `merchant-${index}`,
      maximum: 1,
      minimum: 1,
      total: 1,
    }));
    const fake = fakeSupabase([{ rows }]);
    const result = await queryTransactions({
      cursorSecret,
      query: {
        aggregate: { groupBy: "merchant", metrics: ["total"] },
        filters: {},
        limit: 100,
        operation: "aggregate",
      },
      supabase: fake.client,
      userId: userA,
    });
    expect(result.aggregates).toHaveLength(100);
    expect(result.page).toEqual({ hasMore: true, returned: 100 });
  });

  test("normalizes a precise trailing-30-day total to an exact weekly rate", async () => {
    const fake = fakeSupabase(
      [
        {
          rows: [
            {
              account: null,
              average: 199.9256733333,
              count: 30,
              currency: "USD",
              group: null,
              maximum: 500,
              minimum: 1,
              total: 5997.7702,
            },
          ],
        },
      ],
      "America/Los_Angeles",
    );
    const result = await queryTransactions({
      cursorSecret,
      now: new Date("2026-06-28T19:00:00Z"),
      query: {
        aggregate: { metrics: ["total"], ratePer: "week" },
        filters: {
          dateRange: { preset: "last_30_days" },
          direction: "outflow",
        },
        limit: 20,
        operation: "aggregate",
      },
      supabase: fake.client,
      userId: userA,
    });

    expect(result.aggregates?.[0]?.total).toBe(5997.77);
    expect(result.calculation).toEqual({
      definition: {
        currency: "USD",
        direction: "outflow",
        measure: "total",
        pendingIncluded: true,
      },
      formula: "5997.77 / 30 * 7",
      period: {
        from: "2026-05-30",
        inclusiveDays: 30,
        timezone: "America/Los_Angeles",
        to: "2026-06-28",
      },
      total: 5997.77,
      unit: "USD/week",
      value: 1399.48,
    });
  });

  test("keeps calendar bucketing separate from rate normalization", async () => {
    const fake = fakeSupabase([{ rows: [] }]);
    await queryTransactions({
      cursorSecret,
      query: {
        aggregate: { metrics: ["total"], timeGrain: "week" },
        filters: { dateRange: { from: "2026-06-03", to: "2026-06-17" } },
        limit: 20,
        operation: "aggregate",
      },
      supabase: fake.client,
      userId: userA,
    });
    expect(fake.rpcCalls[0]?.args.p_query).toMatchObject({
      aggregate: { groupBy: "week", metrics: ["total"] },
      filters: { from: "2026-06-03", to: "2026-06-17" },
    });
  });

  test("rejects rate normalization across mixed currencies", async () => {
    const fake = fakeSupabase([
      {
        rows: [
          {
            account: null,
            average: 10,
            count: 1,
            currency: "USD",
            group: null,
            maximum: 10,
            minimum: 10,
            total: 10,
          },
          {
            account: null,
            average: 10,
            count: 1,
            currency: "EUR",
            group: null,
            maximum: 10,
            minimum: 10,
            total: 10,
          },
        ],
      },
    ]);
    await expect(
      queryTransactions({
        cursorSecret,
        query: {
          aggregate: { metrics: ["total"], ratePer: "week" },
          filters: {},
          limit: 20,
          operation: "aggregate",
        },
        supabase: fake.client,
        userId: userA,
      }),
    ).rejects.toThrow("single currency");
  });

  test("uses signed query-bound keysets for stable date and amount pagination", async () => {
    const firstLastId = "00000000-0000-4000-8000-000000000102";
    const fake = fakeSupabase([
      {
        rows: [
          listRow(),
          listRow({ id: firstLastId, sortValue: "2026-06-14" }),
        ],
      },
      {
        rows: [
          listRow({
            id: "00000000-0000-4000-8000-000000000103",
            sortValue: "2026-06-13",
          }),
        ],
      },
    ]);
    const first = await queryTransactions({
      cursorSecret,
      query: { filters: {}, limit: 1, operation: "list" },
      supabase: fake.client,
      userId: userA,
    });
    expect(first.page.hasMore).toBe(true);
    await queryTransactions({
      cursorSecret,
      query: {
        cursor: first.page.nextCursor,
        filters: {},
        limit: 1,
        operation: "list",
      },
      supabase: fake.client,
      userId: userA,
    });
    expect(fake.rpcCalls[1]?.args.p_query).toMatchObject({
      keyset: {
        id: "00000000-0000-4000-8000-000000000101",
        sortValue: "2026-06-15",
      },
    });

    const changedQuery = queryTransactions({
      cursorSecret,
      query: {
        cursor: first.page.nextCursor,
        filters: {},
        limit: 1,
        operation: "list",
        sort: { direction: "ascending", field: "amount" },
      },
      supabase: fake.client,
      userId: userA,
    });
    await expect(changedQuery).rejects.toThrow("Invalid transaction cursor");
  });
});

describe("resolveDateRange", () => {
  const now = new Date("2026-01-01T01:00:00.000Z");
  test("uses the profile timezone for preset boundaries", () => {
    expect(
      resolveDateRange({ preset: "today" }, "America/Los_Angeles", now),
    ).toEqual({ from: "2025-12-31", to: "2025-12-31" });
    expect(resolveDateRange({ preset: "today" }, "UTC", now)).toEqual({
      from: "2026-01-01",
      to: "2026-01-01",
    });
  });
  test("resolves week/month presets and rejects excessive explicit ranges", () => {
    expect(
      resolveDateRange(
        { preset: "last_week" },
        "UTC",
        new Date("2026-06-27T12:00:00Z"),
      ),
    ).toEqual({ from: "2026-06-15", to: "2026-06-21" });
    expect(
      resolveDateRange(
        { preset: "last_month" },
        "UTC",
        new Date("2026-06-27T12:00:00Z"),
      ),
    ).toEqual({ from: "2026-05-01", to: "2026-05-31" });
    expect(() =>
      resolveDateRange({ from: "2024-01-01", to: "2026-01-01" }, "UTC", now),
    ).toThrow("366 days");
  });
});
