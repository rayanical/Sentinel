import { describe, expect, mock, test } from "bun:test";
import type { PlaidApi } from "plaid";
import {
  drainPlaidBaselineSyncs,
  getSupersededPendingTransactionIds,
  reconcilePlaidTransactionPages,
  shouldEnqueueProactiveSync,
} from "./plaid-transaction-sync";

describe("reconcilePlaidTransactionPages", () => {
  test("restarts the complete page loop after a pagination mutation", async () => {
    const cursors: Array<string | undefined> = [];
    let call = 0;
    const transactionsSync = mock(async (request: { cursor?: string }) => {
      cursors.push(request.cursor);
      call += 1;

      if (call === 2) {
        throw {
          response: {
            data: {
              error_code: "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION",
            },
          },
        };
      }

      if (call === 1) {
        return response("first-attempt", "cursor-1", true, 1, 0, 0);
      }

      if (call === 3) {
        return response("restart-first", "cursor-2", true, 1, 0, 0);
      }

      return response("restart-final", "cursor-3", false, 0, 1, 1);
    });
    const plaid = {
      transactionsSync,
    } as unknown as Pick<PlaidApi, "transactionsSync">;
    const persistedRequestIds: string[] = [];

    const result = await reconcilePlaidTransactionPages({
      accessToken: "not-a-real-token",
      initialCursor: "cursor-0",
      persistPage: async (page) => {
        persistedRequestIds.push(page.request_id);
      },
      plaid,
    });

    expect(cursors).toEqual(["cursor-0", "cursor-1", "cursor-0", "cursor-2"]);
    expect(persistedRequestIds).toEqual([
      "first-attempt",
      "restart-first",
      "restart-final",
    ]);
    expect(result.nextCursor).toBe("cursor-3");
    expect(result.paginationRestarts).toBe(1);
    expect(result.totals).toEqual({ added: 1, modified: 1, removed: 1 });
  });
});

describe("proactive sync eligibility", () => {
  test("periodic recovery retries only stale, unfinished active baselines", async () => {
    const filters: unknown[][] = [];
    const query = {
      select: () => query,
      eq: (...v: unknown[]) => {
        filters.push(v);
        return query;
      },
      is: (...v: unknown[]) => {
        filters.push(v);
        return query;
      },
      lte: (...v: unknown[]) => {
        filters.push(v);
        return query;
      },
      or: (...v: unknown[]) => {
        filters.push(v);
        return query;
      },
      order: () => query,
      limit: async () => ({ data: [{ id: "item" }], error: null }),
    };
    const calls: unknown[] = [];
    const results = await drainPlaidBaselineSyncs({
      supabase: { from: () => query } as never,
      now: new Date("2026-11-09T16:00:00Z"),
      sync: async (id, options) => {
        calls.push({ id, options });
        return {} as never;
      },
    });
    expect(filters).toContainEqual(["status", "active"]);
    expect(filters).toContainEqual(["history_baseline_completed_at", null]);
    expect(filters).toContainEqual(["created_at", "2026-11-09T15:55:00.000Z"]);
    expect(calls).toHaveLength(1);
    expect(results).toEqual([{ itemId: "item", status: "synced" }]);
  });
  test("never enqueues bootstrap or manually initiated syncs", () => {
    expect(shouldEnqueueProactiveSync(false, true)).toBe(false);
    expect(shouldEnqueueProactiveSync(true, false)).toBe(false);
  });

  test("enqueues only an incremental webhook sync with an existing cursor", () => {
    expect(shouldEnqueueProactiveSync(true, true)).toBe(true);
  });
});

describe("pending transaction replacement", () => {
  test("identifies unique pending rows superseded by posted transactions", () => {
    expect(
      getSupersededPendingTransactionIds([
        { pending: true, pending_transaction_id: "ignore-pending-row" },
        { pending: false, pending_transaction_id: "pending-transaction-1" },
        { pending: false, pending_transaction_id: "pending-transaction-1" },
        { pending: false, pending_transaction_id: null },
        { pending: false, pending_transaction_id: "pending-transaction-2" },
      ]),
    ).toEqual(["pending-transaction-1", "pending-transaction-2"]);
  });
});

function response(
  requestId: string,
  nextCursor: string,
  hasMore: boolean,
  added: number,
  modified: number,
  removed: number,
) {
  return {
    data: {
      accounts: [],
      added: Array.from({ length: added }, () => ({})),
      has_more: hasMore,
      modified: Array.from({ length: modified }, () => ({})),
      next_cursor: nextCursor,
      removed: Array.from({ length: removed }, () => ({})),
      request_id: requestId,
    },
  };
}
