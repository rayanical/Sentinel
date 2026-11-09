import { expect, test } from "bun:test";
import type { createSupabaseServiceClient } from "../lib/supabase";
import { reconcilePlaidTransactions } from "./wallet-reconciliation";

test("reconciles large sync pages without oversized transaction lookup URLs", async () => {
  const seen: string[] = [];
  const fake = {
    from() {
      const query = {
        select: () => query,
        eq: () => query,
        in: async (_key: string, ids: string[]) => {
          if (ids.length > 100)
            return { data: null, error: new Error("URI too long") };
          seen.push(...ids);
          return { data: [], error: null };
        },
      };
      return query;
    },
  };
  const ids = Array.from({ length: 501 }, (_, i) => `transaction-${i}`);
  await reconcilePlaidTransactions(
    fake as unknown as ReturnType<typeof createSupabaseServiceClient>,
    { plaidTransactionIds: ids, userId: "user" },
  );
  expect(seen).toEqual(ids);
});
