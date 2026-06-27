import { describe, expect, mock, test } from "bun:test";
import type { PlaidApi } from "plaid";
import { reconcilePlaidTransactionPages } from "./plaid-transaction-sync";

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
