import { describe, expect, test } from "bun:test";
import {
  completeInvestigation,
  InvestigationError,
  startInvestigation,
} from "./investigations";

const userId = "11111111-1111-4111-8111-111111111111";
const transactionId = "22222222-2222-4222-8222-222222222222";
const investigationId = "33333333-3333-4333-8333-333333333333";
const previousInvestigationId = "44444444-4444-4444-8444-444444444444";

function startHarness(
  transaction: Record<string, unknown> | null,
  previous?: Record<string, unknown> | null,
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
  const walletQuery = {
    select: () => walletQuery,
    eq: () => walletQuery,
    gte: () => walletQuery,
    lte: () => walletQuery,
    order: () => walletQuery,
    limit: async () => ({ data: [], error: null }),
    maybeSingle: async () => ({ data: null, error: null }),
  };
  const investigationQuery = {
    select: () => investigationQuery,
    eq: (key: string, value: unknown) => {
      filters.push([key, value]);
      return investigationQuery;
    },
    in: (key: string, value: unknown) => {
      filters.push([key, value]);
      return investigationQuery;
    },
    not: () => investigationQuery,
    order: () => investigationQuery,
    limit: () => investigationQuery,
    maybeSingle: async () => ({ data: previous ?? null, error: null }),
    insert: (value: Record<string, unknown>) => {
      inserts.push(value);
      return investigationInsert;
    },
  };
  const investigationInsert = {
    select: () => investigationInsert,
    single: async () => ({ data: { id: investigationId }, error: null }),
  };
  return {
    filters,
    inserts,
    supabase: {
      from: (table: string) => {
        if (table === "transactions") return transactionQuery;
        if (table === "wallet_events") return walletQuery;
        if (table === "investigations") return investigationQuery;
        throw new Error(`Unexpected table: ${table}`);
      },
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

const coverage = [
  {
    source: "transaction" as const,
    status: "queried" as const,
    rationale: "Reviewed.",
  },
  {
    source: "gmail" as const,
    status: "not_relevant" as const,
    rationale: "Not needed.",
  },
  {
    source: "calendar" as const,
    status: "not_relevant" as const,
    rationale: "Not needed.",
  },
  {
    source: "web" as const,
    status: "not_relevant" as const,
    rationale: "Not needed.",
  },
];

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

  test("returns the latest prior assessment for the same transaction automatically", async () => {
    const h = startHarness(transaction, {
      id: previousInvestigationId,
      assessment: "insufficient_evidence",
      confidence: "medium",
      summary: "The first pass was inconclusive.",
    });
    const output = await startInvestigation({
      sessionId: "session",
      supabase: h.supabase,
      transactionId,
      userId,
    });

    expect(h.inserts[0]).not.toHaveProperty("parent_investigation_id");
    expect(output.previousAssessment).toEqual({
      investigationId: previousInvestigationId,
      assessment: "insufficient_evidence",
      confidence: "medium",
      summary: "The first pass was inconclusive.",
    });
  });

  test("scopes prior assessment lookup to the exact transaction", async () => {
    const h = startHarness(transaction);
    const output = await startInvestigation({
      sessionId: "session",
      supabase: h.supabase,
      transactionId,
      userId,
    });
    expect(h.filters).toContainEqual(["transaction_id", transactionId]);
    expect(h.filters).toContainEqual(["status", ["completed", "needs_user"]]);
    expect(output.previousAssessment).toBeNull();
  });

  test("requires Calendar for location-bearing in-store transactions", async () => {
    const h = startHarness({
      ...transaction,
      payment_channel: "in store",
      authorized_datetime: "2026-07-01T12:00:00Z",
      location: { city: "New York", region: "NY", country: "US" },
    });
    const output = await startInvestigation({
      sessionId: "session",
      supabase: h.supabase,
      transactionId,
      userId,
    });
    expect(output.evidenceRequirements).toEqual({ calendar: true });
    expect(h.inserts[0]).toMatchObject({
      metadata: { evidenceRequirements: { calendar: true } },
    });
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
    let lookupComplete = false;
    const query = {
      select: () => query,
      update: () => {
        lookupComplete = true;
        return query;
      },
      eq: (key: string, value: unknown) => {
        filters.push([key, value]);
        return query;
      },
      maybeSingle: async () => ({
        data: lookupComplete
          ? { id: investigationId }
          : {
              id: investigationId,
              status: "running",
              metadata: { evidenceRequirements: { calendar: false } },
            },
        error: null,
      }),
    };
    const result = {
      assessment: "needs_user_confirmation" as const,
      confidence: "low" as const,
      evidence: [],
      sourceCoverage: coverage,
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

  test("rejects required Calendar completion without an audited attempt", async () => {
    const running = {
      id: investigationId,
      status: "running",
      metadata: { evidenceRequirements: { calendar: true } },
      created_at: "2026-07-01T00:00:00Z",
      eve_session_id: "session",
    };
    const investigationQuery = {
      select: () => investigationQuery,
      eq: () => investigationQuery,
      maybeSingle: async () => ({ data: running, error: null }),
    };
    const auditQuery = {
      select: () => auditQuery,
      eq: () => auditQuery,
      in: () => auditQuery,
      contains: () => auditQuery,
      gte: () => auditQuery,
      limit: () => auditQuery,
      maybeSingle: async () => ({ data: null, error: null }),
    };
    const result = {
      assessment: "concerning" as const,
      confidence: "medium" as const,
      evidence: [
        {
          source: "calendar" as const,
          signal: "concerning" as const,
          strength: "moderate" as const,
          fact: "The user was in Spain.",
          rationale: "Travel conflicts with the US card-present location.",
        },
      ],
      sourceCoverage: coverage.map((item) =>
        item.source === "calendar"
          ? { ...item, status: "queried" as const }
          : item,
      ),
      contradictions: ["Travel and purchase locations conflict."],
      missingEvidence: [],
      summary: "The locations conflict.",
      recommendedNextStep: "Confirm whether someone else used the card.",
    };
    await expect(
      completeInvestigation({
        completion: { investigationId, result },
        supabase: {
          from: (table: string) =>
            table === "audit_logs" ? auditQuery : investigationQuery,
        } as never,
        userId,
      }),
    ).rejects.toMatchObject({ kind: "conflict" });
  });

  test("accepts Calendar researched in the batch session before the case starts", async () => {
    const batchId = "55555555-5555-4555-8555-555555555555";
    const batchCreated = "2026-07-01T00:00:00Z";
    const auditTimes: unknown[] = [];
    let updated = false;
    const investigationQuery = {
      select: () => investigationQuery,
      eq: () => investigationQuery,
      update: () => {
        updated = true;
        return investigationQuery;
      },
      maybeSingle: async () => ({
        data: updated
          ? { id: investigationId }
          : {
              id: investigationId,
              status: "running",
              created_at: "2026-07-01T00:05:00Z",
              eve_session_id: "session",
              metadata: {
                evidenceRequirements: { calendar: true },
                batch: {
                  id: batchId,
                  changeType: "added",
                  fingerprint: "fingerprint",
                },
              },
            },
        error: null,
      }),
    };
    const auditQuery = {
      select: () => auditQuery,
      eq: () => auditQuery,
      in: () => auditQuery,
      contains: () => auditQuery,
      gte: (_key: string, value: unknown) => {
        auditTimes.push(value);
        return auditQuery;
      },
      limit: () => auditQuery,
      maybeSingle: async () => ({
        data: auditTimes.at(-1) === batchCreated ? { id: "audit" } : null,
        error: null,
      }),
    };
    const batchQuery = {
      select: () => batchQuery,
      eq: () => batchQuery,
      maybeSingle: async () => ({
        data: {
          id: batchId,
          created_at: batchCreated,
          eve_session_state: { version: 1, sessionId: "session" },
        },
        error: null,
      }),
    };
    const itemQuery = {
      update: () => itemQuery,
      eq: () => itemQuery,
      select: () => itemQuery,
      maybeSingle: async () => ({ data: { batch_id: batchId }, error: null }),
    };
    const result = {
      assessment: "needs_user_confirmation" as const,
      confidence: "medium" as const,
      evidence: [
        {
          source: "calendar" as const,
          signal: "concerning" as const,
          strength: "moderate" as const,
          fact: "A meeting was in another city.",
          rationale: "The meeting overlaps the purchase.",
        },
      ],
      sourceCoverage: coverage.map((item) =>
        item.source === "calendar"
          ? { ...item, status: "queried" as const }
          : item,
      ),
      contradictions: [],
      missingEvidence: [],
      summary: "Locations differ.",
      recommendedNextStep: "Ask the user.",
    };
    const output = await completeInvestigation({
      completion: { investigationId, result },
      sessionId: "session",
      userId,
      supabase: {
        from: (table: string) =>
          ({
            investigations: investigationQuery,
            audit_logs: auditQuery,
            proactive_investigation_batches: batchQuery,
            proactive_investigation_batch_items: itemQuery,
          })[table],
      } as never,
    });
    expect(output.status).toBe("needs_user");
    expect(auditTimes).toEqual([batchCreated]);
  });

  test("rejects an investigation that is no longer running", async () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: null, error: null }),
    };
    const result = {
      assessment: "likely_explained" as const,
      confidence: "high" as const,
      evidence: [],
      sourceCoverage: coverage,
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
