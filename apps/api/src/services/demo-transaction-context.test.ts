import { expect, test } from "bun:test";
import { applyDemoTransactionContext } from "./plaid-transaction-sync";

test("sandbox sync attaches simulator time and place only to the owning item's marked purchase", async () => {
  const before = { ...process.env };
  process.env.DEMO_TRANSACTIONS_ENABLED = "true";
  process.env.PLAID_ENV = "sandbox";
  try {
    const filters: unknown[] = [];
    const context = {
      marker: "SDEMOabcdef123456",
      authorized_at: "2026-11-08T21:00:00Z",
      city: "Boston",
      region: "MA",
      country: "US",
      payment_channel: "in store",
      merchant_website: "https://www.bluebottlecoffee.com",
    };
    const q = {
      select: () => q,
      eq: (...args: unknown[]) => {
        filters.push(args);
        return q;
      },
      in: async (...args: unknown[]) => {
        filters.push(args);
        return { data: [context], error: null };
      },
    };
    const db = {
      from: (table: string) => {
        expect(table).toBe("demo_transaction_context");
        return q;
      },
    };
    const purchase = {
      account_id: "account",
      transaction_id: "id",
      name: `Blue Bottle Coffee ${context.marker}`,
      amount: 8.5,
      date: "2026-11-08",
    };
    const ordinary = {
      account_id: "account",
      transaction_id: "other",
      name: "Other",
      amount: 3,
      date: "2026-11-08",
    };
    const pages = [
      {
        accounts: [],
        added: [purchase, ordinary],
        modified: [],
        removed: [],
        has_more: false,
        next_cursor: "cursor",
        request_id: "request",
      },
    ];
    await applyDemoTransactionContext(db as never, "item", "user", pages);
    expect(filters).toEqual([
      ["user_id", "user"],
      ["plaid_item_id", "item"],
      ["marker", [context.marker]],
    ]);
    expect(purchase).toMatchObject({
      name: "Blue Bottle Coffee",
      authorized_datetime: context.authorized_at,
      location: { city: "Boston", region: "MA", country: "US" },
      payment_channel: "in store",
      website: "https://www.bluebottlecoffee.com",
      sentinel_demo_context: true,
    });
    expect(ordinary).not.toHaveProperty("authorized_datetime");
  } finally {
    for (const key of ["DEMO_TRANSACTIONS_ENABLED", "PLAID_ENV"]) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});
