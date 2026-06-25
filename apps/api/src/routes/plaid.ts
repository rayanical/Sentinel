import { zValidator } from "@hono/zod-validator";
import type { Json, Tables, TablesInsert, TablesUpdate } from "@sentinel/db";
import type { Context } from "hono";
import { Hono } from "hono";
import { CountryCode, Products } from "plaid";
import { z } from "zod";
import { createPlaidClient } from "../lib/plaid";
import { createSupabaseServiceClient } from "../lib/supabase";
import type { ApiEnv } from "../types";

type PlaidAccount = {
  account_id: string;
  balances?: unknown;
  iso_currency_code?: string | null;
  mask?: string | null;
  name: string;
  official_name?: string | null;
  subtype?: string | null;
  type: string;
  unofficial_currency_code?: string | null;
};

type PlaidTransaction = {
  account_id: string;
  amount: number;
  authorized_date?: string | null;
  authorized_datetime?: string | null;
  category?: string[] | null;
  date: string;
  datetime?: string | null;
  iso_currency_code?: string | null;
  location?: unknown;
  merchant_name?: string | null;
  name: string;
  payment_channel?: string | null;
  payment_meta?: unknown;
  pending?: boolean | null;
  pending_transaction_id?: string | null;
  personal_finance_category?: unknown;
  transaction_code?: string | null;
  transaction_id: string;
  unofficial_currency_code?: string | null;
  website?: string | null;
};

type PlaidRemovedTransaction = {
  transaction_id: string;
};

type PlaidItem = Pick<
  Tables<"plaid_items">,
  "id" | "plaid_item_id" | "sync_cursor"
>;

const exchangePublicTokenSchema = z.object({
  institution: z
    .object({
      id: z.string().min(1).optional(),
      name: z.string().min(1).optional(),
    })
    .optional(),
  publicToken: z.string().min(1),
});

const syncRequestSchema = z
  .object({
    itemId: z.string().uuid().optional(),
  })
  .default({});

export const plaidRoutes = new Hono<ApiEnv>()
  .post("/link-token", async (c) => {
    const userId = c.get("userId");
    const plaid = createPlaidClient();
    const supabase = createSupabaseServiceClient();

    await ensureProfile(supabase, userId);

    const response = await plaid.linkTokenCreate({
      client_name: "Sentinel",
      country_codes: [CountryCode.Us],
      language: "en",
      products: [Products.Transactions],
      user: {
        client_user_id: userId,
      },
    });

    await writeAuditLog(supabase, {
      action: "plaid.link_token.created",
      metadata: {
        countryCodes: ["US"],
        products: ["transactions"],
        requestId: response.data.request_id,
      },
      user_id: userId,
    });

    return c.json({
      expiration: response.data.expiration,
      linkToken: response.data.link_token,
      requestId: response.data.request_id,
    });
  })
  .post(
    "/exchange-public-token",
    zValidator("json", exchangePublicTokenSchema),
    async (c) => {
      const userId = c.get("userId");
      const { institution, publicToken } = c.req.valid("json");
      const plaid = createPlaidClient();
      const supabase = createSupabaseServiceClient();

      await ensureProfile(supabase, userId);

      const exchange = await plaid.itemPublicTokenExchange({
        public_token: publicToken,
      });
      const accessToken = exchange.data.access_token;
      const plaidItemExternalId = exchange.data.item_id;

      const accountsResponse = await plaid.accountsGet({
        access_token: accessToken,
      });

      const item = await upsertPlaidItem(supabase, {
        institutionId:
          institution?.id ?? accountsResponse.data.item.institution_id ?? null,
        institutionName: institution?.name ?? null,
        plaidItemExternalId,
        userId,
      });

      await upsertPlaidItemSecret(supabase, {
        accessToken,
        plaidItemId: item.id,
      });

      const accountCount = await upsertPlaidAccounts(
        supabase,
        accountsResponse.data.accounts,
        {
          plaidItemId: item.id,
          userId,
        },
      );

      await writeAuditLog(supabase, {
        action: "plaid.item.exchanged",
        entity_id: item.id,
        entity_type: "plaid_item",
        metadata: {
          accountCount,
          plaidItemExternalId,
          requestId: exchange.data.request_id,
        },
        user_id: userId,
      });

      return c.json(
        {
          accountCount,
          itemId: item.id,
          ok: true,
          plaidItemId: plaidItemExternalId,
          requestId: exchange.data.request_id,
        },
        201,
      );
    },
  )
  .post("/sync", async (c) => {
    const userId = c.get("userId");
    const body = await readOptionalJson(c);
    const { itemId } = syncRequestSchema.parse(body);
    const plaid = createPlaidClient();
    const supabase = createSupabaseServiceClient();

    await ensureProfile(supabase, userId);

    const items = await getSyncItems(supabase, userId, itemId);
    const totals = {
      added: 0,
      items: items.length,
      modified: 0,
      removed: 0,
    };

    for (const item of items) {
      const accessToken = await getAccessToken(supabase, item.id);
      let cursor = item.sync_cursor ?? undefined;
      let hasMore = true;
      const requestIds: string[] = [];
      const itemTotals = {
        added: 0,
        modified: 0,
        removed: 0,
      };

      while (hasMore) {
        const response = await plaid.transactionsSync({
          access_token: accessToken,
          count: 500,
          cursor,
        });

        const {
          accounts,
          added,
          has_more: responseHasMore,
          modified,
          next_cursor: nextCursor,
          removed,
          request_id: requestId,
        } = response.data;

        requestIds.push(requestId);

        await upsertPlaidAccounts(supabase, accounts, {
          plaidItemId: item.id,
          userId,
        });

        const accountIds = await getPlaidAccountIds(supabase, {
          plaidItemId: item.id,
          userId,
        });

        await upsertTransactions(supabase, added, {
          accountIds,
          plaidItemId: item.id,
          userId,
        });
        await upsertTransactions(supabase, modified, {
          accountIds,
          plaidItemId: item.id,
          userId,
        });
        await markRemovedTransactions(supabase, removed, userId);

        itemTotals.added += added.length;
        itemTotals.modified += modified.length;
        itemTotals.removed += removed.length;
        cursor = nextCursor;
        hasMore = responseHasMore;
      }

      await updatePlaidItemSyncCursor(supabase, item.id, cursor ?? null);
      await writeAuditLog(supabase, {
        action: "plaid.transactions.synced",
        entity_id: item.id,
        entity_type: "plaid_item",
        metadata: {
          ...itemTotals,
          requestIds,
        },
        user_id: userId,
      });

      totals.added += itemTotals.added;
      totals.modified += itemTotals.modified;
      totals.removed += itemTotals.removed;
    }

    return c.json({
      ok: true,
      synced: totals,
    });
  });

function toJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value ?? {})) as Json;
}

function toNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

async function ensureProfile(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
) {
  const { error } = await supabase.from("profiles").upsert(
    {
      id: userId,
    },
    { onConflict: "id" },
  );

  if (error) {
    throw error;
  }
}

async function writeAuditLog(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  log: TablesInsert<"audit_logs">,
) {
  const { error } = await supabase.from("audit_logs").insert(log);

  if (error) {
    throw error;
  }
}

async function upsertPlaidItem(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  input: {
    institutionId: string | null;
    institutionName: string | null;
    plaidItemExternalId: string;
    userId: string;
  },
) {
  const { data, error } = await supabase
    .from("plaid_items")
    .upsert(
      {
        institution_id: input.institutionId,
        institution_name: input.institutionName,
        plaid_item_id: input.plaidItemExternalId,
        status: "active",
        user_id: input.userId,
      },
      { onConflict: "plaid_item_id" },
    )
    .select("id")
    .single();

  if (error) {
    throw error;
  }

  return data;
}

async function upsertPlaidItemSecret(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  input: {
    accessToken: string;
    plaidItemId: string;
  },
) {
  const { error } = await supabase.from("plaid_item_secrets").upsert(
    {
      access_token: input.accessToken,
      plaid_item_id: input.plaidItemId,
    },
    { onConflict: "plaid_item_id" },
  );

  if (error) {
    throw error;
  }
}

function mapPlaidAccount(
  account: PlaidAccount,
  input: {
    plaidItemId: string;
    userId: string;
  },
): TablesInsert<"plaid_accounts"> {
  return {
    balances: toJson(account.balances),
    iso_currency_code: account.iso_currency_code ?? null,
    mask: account.mask ?? null,
    name: account.name,
    official_name: account.official_name ?? null,
    plaid_account_id: account.account_id,
    plaid_item_id: input.plaidItemId,
    subtype: toNullableString(account.subtype),
    type: account.type,
    unofficial_currency_code: account.unofficial_currency_code ?? null,
    user_id: input.userId,
  };
}

async function upsertPlaidAccounts(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  accounts: PlaidAccount[],
  input: {
    plaidItemId: string;
    userId: string;
  },
) {
  if (accounts.length === 0) {
    return 0;
  }

  const { error } = await supabase.from("plaid_accounts").upsert(
    accounts.map((account) => mapPlaidAccount(account, input)),
    { onConflict: "plaid_account_id" },
  );

  if (error) {
    throw error;
  }

  return accounts.length;
}

async function getPlaidAccountIds(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  input: {
    plaidItemId: string;
    userId: string;
  },
) {
  const { data, error } = await supabase
    .from("plaid_accounts")
    .select("id, plaid_account_id")
    .eq("plaid_item_id", input.plaidItemId)
    .eq("user_id", input.userId);

  if (error) {
    throw error;
  }

  return new Map(data.map((account) => [account.plaid_account_id, account.id]));
}

function mapPlaidTransaction(
  transaction: PlaidTransaction,
  input: {
    accountIds: Map<string, string>;
    plaidItemId: string;
    userId: string;
  },
): TablesInsert<"transactions"> | null {
  const accountId = input.accountIds.get(transaction.account_id);

  if (!accountId) {
    return null;
  }

  return {
    amount: transaction.amount,
    authorized_date: transaction.authorized_date ?? null,
    authorized_datetime: transaction.authorized_datetime ?? null,
    category: transaction.category ?? [],
    date: transaction.date,
    datetime: transaction.datetime ?? null,
    iso_currency_code: transaction.iso_currency_code ?? null,
    location: toJson(transaction.location),
    merchant_name: transaction.merchant_name ?? null,
    metadata: toJson({
      paymentMeta: transaction.payment_meta ?? {},
      pendingTransactionId: transaction.pending_transaction_id ?? null,
      transactionCode: transaction.transaction_code ?? null,
      website: transaction.website ?? null,
    }),
    name: transaction.name,
    payment_channel: transaction.payment_channel ?? null,
    pending: transaction.pending ?? false,
    personal_finance_category: toJson(transaction.personal_finance_category),
    plaid_account_id: accountId,
    plaid_item_id: input.plaidItemId,
    plaid_transaction_id: transaction.transaction_id,
    removed_at: null,
    unofficial_currency_code: transaction.unofficial_currency_code ?? null,
    user_id: input.userId,
  };
}

async function upsertTransactions(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  transactions: PlaidTransaction[],
  input: {
    accountIds: Map<string, string>;
    plaidItemId: string;
    userId: string;
  },
) {
  const rows = transactions
    .map((transaction) => mapPlaidTransaction(transaction, input))
    .filter((transaction): transaction is TablesInsert<"transactions"> =>
      Boolean(transaction),
    );

  if (rows.length === 0) {
    return;
  }

  const { error } = await supabase.from("transactions").upsert(rows, {
    onConflict: "plaid_transaction_id",
  });

  if (error) {
    throw error;
  }
}

async function markRemovedTransactions(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  transactions: PlaidRemovedTransaction[],
  userId: string,
) {
  const ids = transactions.map((transaction) => transaction.transaction_id);

  if (ids.length === 0) {
    return;
  }

  const { error } = await supabase
    .from("transactions")
    .update({
      removed_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .in("plaid_transaction_id", ids);

  if (error) {
    throw error;
  }
}

async function updatePlaidItemSyncCursor(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  plaidItemId: string,
  cursor: string | null,
) {
  const update: TablesUpdate<"plaid_items"> = {
    sync_cursor: cursor,
    transactions_last_synced_at: new Date().toISOString(),
  };
  const { error } = await supabase
    .from("plaid_items")
    .update(update)
    .eq("id", plaidItemId);

  if (error) {
    throw error;
  }
}

async function getSyncItems(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  itemId?: string,
): Promise<PlaidItem[]> {
  const query = supabase
    .from("plaid_items")
    .select("id, plaid_item_id, sync_cursor")
    .eq("user_id", userId)
    .eq("status", "active");

  const { data, error } = await (itemId ? query.eq("id", itemId) : query);

  if (error) {
    throw error;
  }

  return data;
}

async function getAccessToken(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  plaidItemId: string,
) {
  const { data, error } = await supabase
    .from("plaid_item_secrets")
    .select("access_token")
    .eq("plaid_item_id", plaidItemId)
    .single();

  if (error) {
    throw error;
  }

  return data.access_token;
}

async function readOptionalJson(c: Context<ApiEnv>) {
  const contentLength = c.req.header("content-length");

  if (contentLength === "0") {
    return {};
  }

  try {
    return await c.req.json();
  } catch {
    return {};
  }
}
