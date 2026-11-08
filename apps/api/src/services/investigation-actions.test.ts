import { describe, expect, test } from "bun:test";
import type {
  InvestigationResult,
  InvestigationTransaction,
} from "@sentinel/schemas";
import { drainInvestigationReminders } from "./investigation-reminders";
import {
  applyInvestigationAction,
  findInvestigationContexts,
  startInvestigation,
} from "./investigations";

const userId = "11111111-1111-4111-8111-111111111111";
const otherUser = "99999999-9999-4999-8999-999999999999";
const transactionId = "22222222-2222-4222-8222-222222222222";
const investigationId = "33333333-3333-4333-8333-333333333333";
const now = new Date("2026-11-07T13:00:00Z");
const result: InvestigationResult = {
  assessment: "needs_user_confirmation",
  confidence: "medium",
  evidence: [
    {
      source: "transaction",
      signal: "concerning",
      strength: "weak",
      fact: "An unfamiliar merchant charged 200 USD.",
      rationale: "The user can confirm the purchase.",
    },
  ],
  sourceCoverage: ["transaction", "gmail", "calendar", "web"].map((source) => ({
    source,
    status: "not_relevant",
    rationale: "Synthetic case.",
  })) as InvestigationResult["sourceCoverage"],
  contradictions: [],
  missingEvidence: ["User confirmation"],
  summary: "The purchase needs confirmation.",
  recommendedNextStep: "Ask the user whether they recognize it.",
};
const snapshot: InvestigationTransaction = {
  id: transactionId,
  account: { id: transactionId, name: "Checking", mask: "1234" },
  merchant: "Walmart",
  name: "Walmart",
  plaidAmount: 200,
  amount: 200,
  direction: "outflow",
  currency: "USD",
  postedDate: "2026-11-06",
  postedDatetime: "2026-11-06T10:00:00Z",
  authorizedDate: "2026-11-04",
  authorizedDatetime: null,
  pending: false,
  category: [],
  paymentChannel: "in store",
  location: { city: "Boston" },
};
const transaction = {
  id: transactionId,
  user_id: userId,
  amount: 200,
  merchant_name: "Walmart",
  name: "Walmart",
  iso_currency_code: "USD",
  unofficial_currency_code: null,
  date: "2026-11-06",
  datetime: "2026-11-06T10:00:00Z",
  authorized_date: "2026-11-04",
  authorized_datetime: null,
  pending: false,
  category: [],
  payment_channel: "in store",
  location: { city: "Boston" },
  removed_at: null,
  plaid_accounts: snapshot.account,
};
const caseRow = () => ({
  id: investigationId,
  user_id: userId,
  transaction_id: transactionId,
  trigger_type: "manual",
  status: "needs_user",
  result,
  summary: result.summary,
  assessment: result.assessment,
  confidence: result.confidence,
  metadata: {
    case: { transactionSnapshot: snapshot, actions: [], reminder: null },
  },
  created_at: "2026-11-06T12:00:00Z",
  completed_at: "2026-11-06T12:05:00Z",
  updated_at: "2026-11-06T12:05:00Z",
});
type Row = Record<string, unknown>;

function harness(initial: Row[] = [caseRow()]) {
  const tables: Record<string, Row[]> = {
    investigations: structuredClone(initial),
    transactions: [structuredClone(transaction)],
    audit_logs: [],
    proactive_investigation_batches: [],
    proactive_investigation_batch_items: [],
  };
  const filters: Array<[string, string, unknown]> = [];
  let tick = 0;
  function value(row: Row, key: string): unknown {
    let current: unknown = row;
    for (const part of key.replaceAll("->>", "->").split("->")) {
      if (!current || typeof current !== "object") return undefined;
      current = Reflect.get(current, part);
    }
    return current;
  }
  function from(table: string) {
    const predicates: Array<(row: Row) => boolean> = [];
    let update: Row | null = null;
    let inserted: Row[] | null = null;
    let max = Number.POSITIVE_INFINITY;
    let sort: { key: string; ascending: boolean } | null = null;
    const query = {
      select: () => query,
      eq: (key: string, expected: unknown) => {
        filters.push([table, key, expected]);
        predicates.push((row) => value(row, key) === expected);
        return query;
      },
      in: (key: string, expected: unknown[]) => {
        predicates.push((row) => expected.includes(value(row, key)));
        return query;
      },
      is: (key: string, expected: unknown) => {
        predicates.push((row) => (value(row, key) ?? null) === expected);
        return query;
      },
      not: (key: string, _operator: string, expected: unknown) => {
        predicates.push((row) => (value(row, key) ?? null) !== expected);
        return query;
      },
      lt: (key: string, expected: string) => {
        predicates.push((row) => String(value(row, key)) < expected);
        return query;
      },
      gte: (key: string, expected: string) => {
        predicates.push(
          (row) =>
            typeof value(row, key) === "string" &&
            String(value(row, key)) >= expected,
        );
        return query;
      },
      lte: (key: string, expected: string) => {
        predicates.push(
          (row) =>
            typeof value(row, key) === "string" &&
            String(value(row, key)) <= expected,
        );
        return query;
      },
      order: (key: string, options: { ascending: boolean }) => {
        sort = { key, ascending: options.ascending };
        return query;
      },
      limit: (limit: number) => {
        max = limit;
        return query;
      },
      insert: (rows: Row | Row[]) => {
        inserted = Array.isArray(rows) ? rows : [rows];
        return query;
      },
      update: (next: Row) => {
        update = next;
        return query;
      },
      maybeSingle: async () => ({ data: execute()[0] ?? null, error: null }),
      single: async () => ({ data: execute()[0] ?? null, error: null }),
      // biome-ignore lint/suspicious/noThenProperty: Supabase query builders are intentionally thenable.
      then: (resolve: (result: { data: Row[]; error: null }) => unknown) =>
        Promise.resolve({ data: execute(), error: null }).then(resolve),
    };
    function execute() {
      if (!tables[table]) tables[table] = [];
      const rows = tables[table];
      if (inserted) {
        const added = inserted.map((row) => ({
          id: crypto.randomUUID(),
          created_at: now.toISOString(),
          updated_at: now.toISOString(),
          completed_at: null,
          ...structuredClone(row),
        }));
        rows.push(...added);
        inserted = null;
        return added;
      }
      let selected = rows.filter((row) =>
        predicates.every((match) => match(row)),
      );
      if (sort) {
        const order = sort;
        selected.sort(
          (a, b) =>
            String(value(a, order.key)).localeCompare(
              String(value(b, order.key)),
            ) * (order.ascending ? 1 : -1),
        );
      }
      selected = selected.slice(0, max);
      if (update) {
        for (const row of selected)
          Object.assign(row, structuredClone(update), {
            updated_at: new Date(now.getTime() + ++tick).toISOString(),
          });
        update = null;
      }
      return structuredClone(selected);
    }
    return query;
  }
  return { tables, filters, supabase: { from } as never };
}

describe("persisted investigation workflow", () => {
  test("keeps authorization separate from posting and snapshots date-only uncertainty", async () => {
    const h = harness([]);
    const started = await startInvestigation({
      supabase: h.supabase,
      userId,
      transactionId,
      sessionId: "proactive-session",
    });
    expect(started.transaction.authorizedDate).toBe("2026-11-04");
    expect(started.transaction.postedDate).toBe("2026-11-06");
    expect(started.evidenceRequirements.calendar).toBe(false);
    expect(h.tables.investigations?.[0]?.metadata).toMatchObject({
      case: { transactionSnapshot: started.transaction },
    });
  });

  test("a fresh session reloads historical findings after transaction data changes", async () => {
    const h = harness();
    h.tables.transactions = [
      { ...transaction, merchant_name: "Changed descriptor", amount: 201 },
    ];
    const found = await findInvestigationContexts({
      supabase: h.supabase,
      userId,
      query: { selector: { kind: "investigation", investigationId } },
    });
    expect(found.cases[0]).toMatchObject({
      investigationId,
      transactionId,
      snapshotSource: "at_start",
      transaction: { merchant: "Walmart", amount: 200 },
      result,
    });
    expect(h.filters).toContainEqual(["investigations", "user_id", userId]);
  });

  test("recent alerts exclude suppressed or undelivered proactive cases", async () => {
    const h = harness([{ ...caseRow(), trigger_type: "webhook" }]);
    const batchId = crypto.randomUUID();
    h.tables.proactive_investigation_batches = [
      {
        id: batchId,
        user_id: userId,
        delivered_at: "2026-11-06T12:06:00Z",
        status: "completed",
      },
      {
        id: crypto.randomUUID(),
        user_id: userId,
        delivered_at: null,
        status: "completed",
      },
    ];
    h.tables.proactive_investigation_batch_items = [
      { batch_id: batchId, investigation_id: investigationId },
      {
        batch_id: h.tables.proactive_investigation_batches[1]?.id,
        investigation_id: crypto.randomUUID(),
      },
    ];
    const found = await findInvestigationContexts({
      supabase: h.supabase,
      userId,
      query: { selector: { kind: "recent_alerts", limit: 5 } },
    });
    expect(found.cases).toHaveLength(1);
    expect(found.cases[0]?.alertDeliveredAt).toBe("2026-11-06T12:06:00Z");
  });

  test.each([
    "recognized",
    "unrecognized",
  ] as const)("records %s against the exact charge without rewriting the assessment", async (kind) => {
    const h = harness();
    const output = await applyInvestigationAction({
      supabase: h.supabase,
      userId,
      sessionId: "new-session",
      now,
      command: { investigationId, action: { kind } },
    });
    expect(output.kind).toBe("recorded");
    expect(h.tables.investigations?.[0]?.result).toEqual(result);
    expect(h.tables.investigations?.[0]?.metadata).toMatchObject({
      case: { actions: [{ kind, transactionId, at: now.toISOString() }] },
    });
  });

  test("reopens a case as a fresh linked adaptive run", async () => {
    const h = harness();
    const output = await applyInvestigationAction({
      supabase: h.supabase,
      userId,
      sessionId: "followup-session",
      now,
      command: {
        investigationId,
        action: {
          kind: "investigate_further",
          progressMessage: "I'll look for more evidence.",
        },
      },
    });
    expect(output.kind).toBe("investigation_started");
    expect(h.tables.investigations).toHaveLength(2);
    expect(h.tables.investigations?.[1]).toMatchObject({
      transaction_id: transactionId,
      status: "running",
      eve_session_id: "followup-session",
      metadata: { case: { reopenedFrom: investigationId } },
    });
    expect(h.tables.investigations?.[0]?.result).toEqual(result);
  });

  test("a requested reminder delivers natively once and remains bound to the case", async () => {
    const h = harness();
    const scheduled = await applyInvestigationAction({
      supabase: h.supabase,
      userId,
      sessionId: "chat",
      now,
      command: {
        investigationId,
        action: { kind: "remind_later", when: { kind: "after", minutes: 60 } },
      },
    });
    expect(scheduled.kind).toBe("reminder_scheduled");
    const sends: unknown[] = [];
    const dependencies = {
      supabase: h.supabase,
      now: new Date("2026-11-07T14:01:00Z"),
      resolveChat: async () => 42,
      send: async (input: unknown) => {
        sends.push(input);
        return true;
      },
    };
    expect(await drainInvestigationReminders(dependencies)).toEqual([
      { investigationId, status: "delivered" },
    ]);
    expect(await drainInvestigationReminders(dependencies)).toEqual([]);
    expect(sends).toHaveLength(1);
    expect(sends[0]).toMatchObject({
      deliveryKind: "reminder",
      investigationId,
      transactionId,
      userId,
      chatId: 42,
    });
  });

  test("recognizing a case cancels a pending reminder", async () => {
    const h = harness();
    await applyInvestigationAction({
      supabase: h.supabase,
      userId,
      sessionId: "chat",
      now,
      command: {
        investigationId,
        action: { kind: "remind_later", when: { kind: "after", minutes: 60 } },
      },
    });
    await applyInvestigationAction({
      supabase: h.supabase,
      userId,
      sessionId: "chat",
      now,
      command: { investigationId, action: { kind: "recognized" } },
    });
    const sends: unknown[] = [];
    expect(
      await drainInvestigationReminders({
        supabase: h.supabase,
        now: new Date("2026-11-07T15:00:00Z"),
        send: async (input) => {
          sends.push(input);
          return true;
        },
      }),
    ).toEqual([]);
    expect(sends).toEqual([]);
  });

  test("another user cannot read or decide the case", async () => {
    const h = harness();
    expect(
      (
        await findInvestigationContexts({
          supabase: h.supabase,
          userId: otherUser,
          query: { selector: { kind: "recent", limit: 5 } },
        })
      ).cases,
    ).toEqual([]);
    await expect(
      applyInvestigationAction({
        supabase: h.supabase,
        userId: otherUser,
        sessionId: "chat",
        now,
        command: { investigationId, action: { kind: "unrecognized" } },
      }),
    ).rejects.toMatchObject({ kind: "not_found" });
    expect(h.tables.investigations?.[0]?.metadata).toMatchObject({
      case: { actions: [] },
    });
  });
});
