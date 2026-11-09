import { describe, expect, test } from "bun:test";
import { disconnectPlaidItem, exchangePlaidPublicToken } from "./plaid-items";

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

describe("Plaid disconnect", () => {
  function harness(
    options: {
      owner?: string;
      status?: string;
      secret?: boolean;
      removeError?: unknown;
    } = {},
  ) {
    let status = options.status ?? "active";
    let hasSecret = options.secret ?? true;
    const audits: unknown[] = [];
    const calls: unknown[] = [];
    const supabase = {
      from(table: string) {
        const filters: Record<string, string> = {};
        let update: Record<string, unknown> | undefined;
        let deleting = false;
        const query = {
          select: () => query,
          eq: (key: string, value: string) => {
            filters[key] = value;
            if (update && typeof update.status === "string") {
              status = update.status;
              return Promise.resolve({ error: null });
            }
            if (deleting) {
              hasSecret = false;
              return Promise.resolve({ error: null });
            }
            return query;
          },
          update: (value: Record<string, unknown>) => {
            update = value;
            return query;
          },
          delete: () => {
            deleting = true;
            return query;
          },
          insert: async (value: unknown) => {
            audits.push(value);
            return { error: null };
          },
          maybeSingle: async () => ({
            data:
              table === "plaid_items"
                ? filters.user_id === (options.owner ?? "user")
                  ? { id: "item", status }
                  : null
                : hasSecret
                  ? { access_token: "private-token" }
                  : null,
            error: null,
          }),
        };
        return query;
      },
    } as never;
    const plaid = {
      itemRemove: async (input: unknown) => {
        calls.push(input);
        if (options.removeError) throw options.removeError;
        return { data: { request_id: "request" } };
      },
    } as never;
    return {
      audits,
      calls,
      plaid,
      supabase,
      getStatus: () => status,
      hasSecret: () => hasSecret,
    };
  }

  test("disconnects an owned item, deletes its secret, and is repeatable", async () => {
    const h = harness();
    const input = {
      itemId: "item",
      userId: "user",
      plaid: h.plaid,
      supabase: h.supabase,
    };
    expect(await disconnectPlaidItem(input)).toEqual({ itemId: "item" });
    expect(await disconnectPlaidItem(input)).toEqual({ itemId: "item" });
    expect(h.getStatus()).toBe("revoked");
    expect(h.hasSecret()).toBe(false);
    expect(h.calls).toEqual([{ access_token: "private-token" }]);
    expect(h.audits).toHaveLength(1);
    expect(JSON.stringify(h.audits)).not.toContain("private-token");
  });

  test("does not access another user's item", async () => {
    const h = harness({ owner: "other" });
    expect(
      await disconnectPlaidItem({
        itemId: "item",
        userId: "user",
        plaid: h.plaid,
        supabase: h.supabase,
      }),
    ).toBeNull();
    expect(h.calls).toHaveLength(0);
    expect(h.audits).toHaveLength(0);
  });

  test("recovers when Plaid already removed the item", async () => {
    const h = harness({ removeError: { error_code: "ITEM_NOT_FOUND" } });
    await disconnectPlaidItem({
      itemId: "item",
      userId: "user",
      plaid: h.plaid,
      supabase: h.supabase,
    });
    expect(h.getStatus()).toBe("revoked");
    expect(h.hasSecret()).toBe(false);
  });

  test("retains local connection on other Plaid errors", async () => {
    const h = harness({ removeError: { error_code: "INVALID_ACCESS_TOKEN" } });
    expect(
      disconnectPlaidItem({
        itemId: "item",
        userId: "user",
        plaid: h.plaid,
        supabase: h.supabase,
      }),
    ).rejects.toEqual({ error_code: "INVALID_ACCESS_TOKEN" });
    expect(h.getStatus()).toBe("active");
    expect(h.hasSecret()).toBe(true);
  });
});
