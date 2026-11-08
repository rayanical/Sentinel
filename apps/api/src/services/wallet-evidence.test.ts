import { describe, expect, test } from "bun:test";
import type { createSupabaseServiceClient } from "../lib/supabase";
import { getWalletEvidence } from "./wallet-evidence";

type Supabase = ReturnType<typeof createSupabaseServiceClient>;

function client(
  options: {
    authorized?: string | null;
    amount?: number;
    confidence?: string;
  } = {},
) {
  const scopes: string[] = [];
  const bounds: string[] = [];
  const event = {
    id: "wallet-1",
    amount: 25,
    currency: "USD",
    merchant: "Amazon",
    occurred_at: "2026-07-11T18:10:00.000Z",
    city: "Boston",
    region: "MA",
    country: "US",
    match_status: "matched",
    match_confidence: options.confidence ?? "high",
    matched_transaction_id: "transaction-1",
  };
  const transaction = {
    id: "transaction-1",
    amount: options.amount ?? 25,
    iso_currency_code: "USD",
    merchant_name: "Amazon",
    name: "Amazon",
    pending: false,
    authorized_datetime:
      options.authorized === undefined ? event.occurred_at : options.authorized,
    datetime: event.occurred_at,
  };
  const fake = {
    from(table: string) {
      let exact = false;
      const query = {
        select: () => query,
        eq: (key: string, value: string) => {
          if (key === "user_id") scopes.push(value);
          if (key === "matched_transaction_id") exact = true;
          return query;
        },
        is: () => query,
        or: () => query,
        order: () => query,
        gte: (_key: string, value: string) => {
          bounds.push(value);
          return query;
        },
        lte: (_key: string, value: string) => {
          bounds.push(value);
          return query;
        },
        maybeSingle: async () => ({
          data: table === "transactions" ? transaction : exact ? event : null,
          error: null,
        }),
        range: async () => ({ data: [transaction], error: null }),
        limit: async () => ({
          data: [
            event,
            {
              ...event,
              id: "wallet-2",
              occurred_at: "2026-07-11T20:10:00.000Z",
              city: "Chicago",
              region: "IL",
              matched_transaction_id: null,
              match_status: "unmatched",
              match_confidence: null,
            },
          ],
          error: null,
        }),
      };
      return query;
    },
  };
  return { supabase: fake as unknown as Supabase, scopes, bounds };
}

describe("wallet evidence", () => {
  test("verifies a match and returns only coarse user-scoped location", async () => {
    const { supabase, scopes, bounds } = client();
    const evidence = await getWalletEvidence(supabase, {
      userId: "user-1",
      transactionId: "transaction-1",
    });
    expect(evidence?.hasTrustedMatch).toBe(true);
    expect(evidence?.observations[0]).toEqual({
      eventId: "wallet-1",
      relation: "trusted_match",
      occurredAt: "2026-07-11T18:10:00.000Z",
      city: "Boston",
      region: "MA",
      country: "US",
      matchStatus: "matched",
      matchConfidence: "high",
    });

    expect(evidence?.observations[1]).toMatchObject({
      eventId: "wallet-2",
      relation: "nearby",
      occurredAt: "2026-07-11T20:10:00.000Z",
      city: "Chicago",
    });
    expect(bounds).toEqual([
      "2026-07-11T06:10:00.000Z",
      "2026-07-12T06:10:00.000Z",
    ]);
    expect(scopes).toEqual(["user-1", "user-1", "user-1", "user-1"]);
  });

  test("does not trust a high-confidence posted-only or changed-amount match", async () => {
    for (const options of [
      { authorized: null },
      { amount: 26 },
      { confidence: "medium" },
    ]) {
      const { supabase } = client(options);
      const evidence = await getWalletEvidence(supabase, {
        userId: "user-1",
        transactionId: "transaction-1",
      });
      expect(evidence?.hasTrustedMatch).toBe(false);
      expect(evidence?.observations[0]?.relation).toBe("possible_match");
    }
  });
});
