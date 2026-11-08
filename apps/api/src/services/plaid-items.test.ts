import { describe, expect, test } from "bun:test";
import { exchangePlaidPublicToken } from "./plaid-items";

describe("Plaid institution identity", () => {
  test("persists the server-returned institution identity instead of Link metadata", async () => {
    const writes: Array<{ table: string; value: unknown }> = [];
    const supabase = {
      from(table: string) {
        if (table === "plaid_items") {
          let value: unknown;
          const query = {
            upsert(input: unknown) {
              value = input;
              writes.push({ table, value });
              return query;
            },
            select() {
              return query;
            },
            single: async () => ({
              data: { id: "internal-item-id" },
              error: null,
            }),
          };
          return query;
        }
        return {
          insert: async () => ({ error: null }),
          upsert: async () => ({ error: null }),
        };
      },
    } as never;
    const plaid = {
      accountsGet: async () => ({
        data: {
          accounts: [],
          item: {
            item_id: "plaid-item-id",
            institution_id: "ins_server",
            institution_name: "Verified Bank",
          },
        },
      }),
      itemPublicTokenExchange: async () => ({
        data: {
          access_token: "server-access-token",
          item_id: "plaid-item-id",
          request_id: "exchange-request",
        },
      }),
      transactionsSync: async () => ({ data: {} }),
    };

    await exchangePlaidPublicToken({
      institution: { id: "client-institution", name: "Client Bank Name" },
      plaid: plaid as never,
      publicToken: "public-token",
      supabase,
      sync: async () => ({
        added: 0,
        itemId: "internal-item-id",
        modified: 0,
        removed: 0,
        requestIds: [],
        proactiveBatches: 0,
      }),
      userId: "trusted-user",
    });

    expect(
      writes.find((write) => write.table === "plaid_items")?.value,
    ).toMatchObject({
      institution_id: "ins_server",
      institution_name: "Verified Bank",
    });
  });
});
