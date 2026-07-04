import { describe, expect, test } from "bun:test";
import {
  completeInvestigation,
  InvestigationError,
  startInvestigation,
} from "./investigations";

const userId = "11111111-1111-4111-8111-111111111111";
const transactionId = "22222222-2222-4222-8222-222222222222";
const investigationId = "33333333-3333-4333-8333-333333333333";
const parentInvestigationId = "44444444-4444-4444-8444-444444444444";

function startHarness(
  transaction: Record<string, unknown> | null,
  parent?: Record<string, unknown> | null,
) {
  const filters: Array<[string, unknown]> = [];
  const inserts: Record<string, unknown>[] = [];
  const transactionQuery = {
    select: () => transactionQuery,
    eq: (key: string, value: unknown) => {
      filters.push([key, value]);
      return transactionQuery;
    },
    is: (key: string, value: unknown) => {
      filters.push([key, value]);
      return transactionQuery;
    },
    maybeSingle: async () => ({ data: transaction, error: null }),
  };
  const insertQuery = {
    insert: (value: Record<string, unknown>) => {
      inserts.push(value);
      return insertQuery;
    },
    select: () => insertQuery,
    eq: () => insertQuery,
    maybeSingle: async () => ({ data: parent ?? null, error: null }),
    single: async () => ({ data: { id: investigationId }, error: null }),
  };
  return {
    filters,
    inserts,
    supabase: {
      from: (table: string) =>
        table === "transactions" ? transactionQuery : insertQuery,
    } as never,
  };
}

const transaction = {
  id: transactionId,
  amount: -800,
  merchant_name: null,
  name: "Payroll",
  iso_currency_code: "USD",
  unofficial_currency_code: null,
  date: "2026-07-01",
  datetime: null,
  pending: false,
  category: ["Income"],
  payment_channel: null,
  location: { city: "Los Angeles", lat: 34, address: "private" },
  plaid_accounts: { id: transactionId, name: "Checking", mask: "1234" },
};

describe("investigation service", () => {
  test("scopes the exact active transaction and normalizes Plaid signs", async () => {
    const h = startHarness(transaction);
    const output = await startInvestigation({
      sessionId: "session",
      supabase: h.supabase,
      transactionId,
      userId,
    });
    expect(h.filters).toContainEqual(["user_id", userId]);
    expect(h.filters).toContainEqual(["removed_at", null]);
    expect(output.transaction).toMatchObject({
      plaidAmount: -800,
      amount: 800,
      direction: "inflow",
      location: { city: "Los Angeles" },
    });
    expect(JSON.stringify(output)).not.toMatch(/private|lat/);
  });

  test("normalizes missing categories before creating the investigation", async () => {
    const h = startHarness({ ...transaction, category: null });
    const output = await startInvestigation({
      sessionId: "session",
      supabase: h.supabase,
      transactionId,
      userId,
    });
    expect(output.transaction.category).toEqual([]);
  });

  test("creates an immutable continuation linked to a completed assessment", async () => {
    const h = startHarness(transaction, {
      id: parentInvestigationId,
      transaction_id: transactionId,
      status: "completed",
      assessment: "insufficient_evidence",
      confidence: "medium",
      summary: "The first pass was inconclusive.",
    });
    const output = await startInvestigation({
      sessionId: "session",
      supabase: h.supabase,
      transactionId,
      parentInvestigationId,
      userId,
    });

    expect(h.inserts[0]).toMatchObject({
      parent_investigation_id: parentInvestigationId,
    });
    expect(output.previousAssessment).toEqual({
      investigationId: parentInvestigationId,
      assessment: "insufficient_evidence",
      confidence: "medium",
      summary: "The first pass was inconclusive.",
    });
  });

  test("rejects a continuation for a different transaction", async () => {
    const h = startHarness(transaction, {
      id: parentInvestigationId,
      transaction_id: crypto.randomUUID(),
      status: "completed",
      assessment: "insufficient_evidence",
      confidence: "medium",
      summary: "Different transaction.",
    });
    await expect(
      startInvestigation({
        sessionId: "session",
        supabase: h.supabase,
        transactionId,
        parentInvestigationId,
        userId,
      }),
    ).rejects.toMatchObject({ kind: "conflict" });
    expect(h.inserts).toHaveLength(0);
  });

  test("treats foreign or removed transactions as not found", async () => {
    const h = startHarness(null);
    await expect(
      startInvestigation({
        sessionId: "session",
        supabase: h.supabase,
        transactionId,
        userId,
      }),
    ).rejects.toMatchObject({ kind: "not_found" });
  });

  test("only completes a running owned investigation and maps needs-user", async () => {
    const filters: Array<[string, unknown]> = [];
    const query = {
      update: () => query,
      select: () => query,
      eq: (key: string, value: unknown) => {
        filters.push([key, value]);
        return query;
      },
      maybeSingle: async () => ({ data: { id: investigationId }, error: null }),
    };
    const result = {
      assessment: "needs_user_confirmation" as const,
      confidence: "low" as const,
      evidence: [],
      contradictions: [],
      missingEvidence: ["A receipt"],
      summary: "More context is needed.",
      recommendedNextStep: "Ask the user.",
    };
    const output = await completeInvestigation({
      completion: { investigationId, result },
      supabase: { from: () => query } as never,
      userId,
    });
    expect(filters).toContainEqual(["user_id", userId]);
    expect(filters).toContainEqual(["status", "running"]);
    expect(output.status).toBe("needs_user");
  });

  test("rejects an investigation that is no longer running", async () => {
    let calls = 0;
    const query = {
      update: () => query,
      select: () => query,
      eq: () => query,
      maybeSingle: async () =>
        ++calls === 1
          ? { data: null, error: null }
          : { data: { id: investigationId, status: "completed" }, error: null },
    };
    const result = {
      assessment: "likely_explained" as const,
      confidence: "high" as const,
      evidence: [],
      contradictions: [],
      missingEvidence: [],
      summary: "Explained.",
      recommendedNextStep: "No action.",
    };
    await expect(
      completeInvestigation({
        completion: { investigationId, result },
        supabase: { from: () => query } as never,
        userId,
      }),
    ).rejects.toBeInstanceOf(InvestigationError);
  });
});
