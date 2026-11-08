import { describe, expect, test } from "bun:test";
import {
  completeProactiveBatch,
  getProactiveBatchContext,
  processProactiveInvestigationBatch,
} from "./proactive-investigations";

const userId = "11111111-1111-4111-8111-111111111111";
const transactionId = "22222222-2222-4222-8222-222222222222";
const batchId = "33333333-3333-4333-8333-333333333333";
const caseId = "44444444-4444-4444-8444-444444444444";
const otherCaseId = "55555555-5555-4555-8555-555555555555";
const otherTransactionId = "66666666-6666-4666-8666-666666666666";
const time = "2026-07-11T18:10:00.000Z";
const transaction = {
  id: transactionId,
  amount: 25,
  iso_currency_code: "USD",
  merchant_name: "Amazon",
  name: "Amazon",
  pending: false,
  authorized_datetime: time,
  datetime: time,
};
const snapshot = {
  id: transactionId,
  account: { id: userId, name: "Checking", mask: null },
  merchant: "Amazon",
  name: "Amazon",
  plaidAmount: 25,
  amount: 25,
  direction: "outflow",
  currency: "USD",
  postedDate: "2026-07-11",
  postedDatetime: time,
  authorizedDate: "2026-07-11",
  authorizedDatetime: time,
  pending: false,
  category: [],
  paymentChannel: null,
};

function harness({ ambiguous = false, completed = false, mixed = false } = {}) {
  const writes: Array<Record<string, unknown>> = [];
  const item = {
    transaction_id: transactionId,
    transaction_snapshot: snapshot,
    change_type: "added",
    status: completed ? "completed" : "queued",
    investigation_id: completed ? caseId : null,
    finding: null,
  };
  const wallet = {
    id: "wallet-1",
    amount: 25,
    currency: "USD",
    merchant: "Amazon",
    occurred_at: time,
    city: "Boston",
    region: "MA",
    country: "US",
    match_status: ambiguous ? "ambiguous" : "matched",
    match_confidence: ambiguous ? null : "high",
    matched_transaction_id: ambiguous ? null : transactionId,
  };
  const result = {
    assessment: "concerning",
    confidence: "high",
    evidence: [],
    sourceCoverage: ["transaction", "gmail", "calendar", "web"].map(
      (source) => ({ source, status: "queried", rationale: "Checked." }),
    ),
    contradictions: [],
    missingEvidence: [],
    summary: "Please check this charge.",
    recommendedNextStep: "Review it.",
  };
  const supabase = {
    rpc: async () => ({
      data: [
        {
          id: batchId,
          user_id: userId,
          attempts: 1,
          notification_decision: {
            kind: "notify",
            investigationIds: mixed ? [caseId, otherCaseId] : [caseId],
            message: mixed
              ? "Amazon matched charge and unmatched charge."
              : "Please check this charge.",
            rationale: "Needs review.",
          },
        },
      ],
      error: null,
    }),
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let update: Record<string, unknown> | undefined;
      const response = () => {
        if (table === "proactive_investigation_batches" && update)
          writes.push(update);
        if (table === "telegram_links")
          return {
            data: { telegram_chat_id: 42, telegram_user_id: 42 },
            error: null,
          };
        if (table === "proactive_investigation_batches")
          return {
            data: {
              id: batchId,
              status: "running",
              eve_session_state: { sessionId: "session" },
            },
            error: null,
          };
        if (table === "proactive_investigation_batch_items") {
          if (update) {
            writes.push(update);
            return { data: { transaction_id: transactionId }, error: null };
          }
          return { data: [item], count: 1, error: null };
        }
        if (table === "transactions")
          return {
            data:
              filters.id === otherTransactionId
                ? { ...transaction, id: otherTransactionId }
                : transaction,
            error: null,
          };
        if (table === "wallet_events")
          return {
            data: filters.matched_transaction_id
              ? ambiguous ||
                filters.matched_transaction_id === otherTransactionId
                ? null
                : wallet
              : [wallet],
            error: null,
          };
        if (table === "investigations")
          return {
            data: [
              {
                id: caseId,
                transaction_id: transactionId,
                status: "completed",
                assessment: "concerning",
                result,
                metadata: { case: { transactionSnapshot: snapshot } },
              },
              ...(mixed
                ? [
                    {
                      id: otherCaseId,
                      transaction_id: otherTransactionId,
                      status: "completed",
                      assessment: "concerning",
                      result: {
                        ...result,
                        summary: "Please check the unmatched charge.",
                      },
                      metadata: {
                        case: {
                          transactionSnapshot: {
                            ...snapshot,
                            id: otherTransactionId,
                            merchant: "Other Shop",
                            name: "Other Shop",
                          },
                        },
                      },
                    },
                  ]
                : []),
            ],
            error: null,
          };
        throw new Error(`Unexpected table ${table}`);
      };
      const query = {
        insert: async () => ({ error: null }),
        select: () => query,
        update: (value: Record<string, unknown>) => {
          update = value;
          return query;
        },
        eq: (key: string, value: unknown) => {
          filters[key] = value;
          return query;
        },
        not: () => query,
        is: () => query,
        in: () => query,
        or: () => query,
        order: () => query,
        gte: () => query,
        lte: () => query,
        maybeSingle: async () => response(),
        range: async () => ({ data: [transaction], error: null }),
        limit: () => query,
        // biome-ignore lint/suspicious/noThenProperty: Supabase query builders are awaitable.
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve(response()).then(resolve),
      };
      return query;
    },
  } as never;
  return { supabase, writes };
}

describe("proactive Wallet evidence", () => {
  test("persists a trusted match as likely explained", async () => {
    const h = harness();
    const context = await getProactiveBatchContext({
      batchId,
      sessionId: "session",
      userId,
      supabase: h.supabase,
    });
    expect(context.items[0]?.status).toBe("triaged");
    expect(context.items[0]?.finding).toMatchObject({
      assessment: "likely_explained",
      evidence: [{ source: "wallet", sourceReference: "wallet-1" }],
    });
    expect(h.writes).toHaveLength(1);
  });

  test("leaves an ambiguous observation queued", async () => {
    const h = harness({ ambiguous: true });
    const context = await getProactiveBatchContext({
      batchId,
      sessionId: "session",
      userId,
      supabase: h.supabase,
    });
    expect(context.items[0]?.status).toBe("queued");
    expect(context.items[0]?.walletEvidence?.hasTrustedMatch).toBe(false);
    expect(h.writes).toHaveLength(0);
  });

  test("rejects a notification when a trusted match arrives before completion", async () => {
    const h = harness({ completed: true });
    await expect(
      completeProactiveBatch({
        sessionId: "session",
        userId,
        supabase: h.supabase,
        completion: {
          batchId,
          decision: {
            kind: "notify",
            investigationIds: [caseId],
            message: "Please check this charge.",
            rationale: "Needs review.",
          },
        },
      }),
    ).rejects.toThrow("Wallet evidence changed");
    expect(h.writes).toHaveLength(0);
  });
  test("suppresses delivery when a trusted match arrives after the decision", async () => {
    const h = harness({ completed: true });
    let sends = 0;
    const result = await processProactiveInvestigationBatch(batchId, {
      supabase: h.supabase,
      send: async () => {
        sends += 1;
        return true;
      },
    });
    expect(result.status).toBe("completed");
    expect(sends).toBe(0);
    expect(h.writes).toContainEqual(
      expect.objectContaining({ delivery_status: "suppressed" }),
    );
  });
  test("delivers only unmatched cases when a match arrives after the decision", async () => {
    const h = harness({ completed: true, mixed: true });
    const sent: Array<{ message: string; caseIds: string[] }> = [];
    const result = await processProactiveInvestigationBatch(batchId, {
      supabase: h.supabase,
      send: async (input) => {
        sent.push({
          message: input.message,
          caseIds: input.cases.map((entry) => entry.investigationId),
        });
        return true;
      },
    });
    expect(result.status).toBe("completed");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.caseIds).toEqual([otherCaseId]);
    expect(sent[0]?.message).toContain("Other Shop");
    expect(sent[0]?.message).not.toContain("Amazon");
    expect(h.writes).toContainEqual(
      expect.objectContaining({
        notification_decision: expect.objectContaining({
          kind: "notify",
          investigationIds: [otherCaseId],
          message: sent[0]?.message,
        }),
      }),
    );
  });
});
