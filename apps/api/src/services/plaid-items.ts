import type { Json, TablesInsert, TablesUpdate } from "@sentinel/db";
import type { PlaidApi } from "plaid";
import { createPlaidClient } from "../lib/plaid";
import { createSupabaseServiceClient } from "../lib/supabase";
import {
  getPlaidErrorCode,
  PlaidSyncBusyError,
  type PlaidSyncResult,
  syncPlaidItem,
  upsertPlaidAccounts,
} from "./plaid-transaction-sync";

type SupabaseServiceClient = ReturnType<typeof createSupabaseServiceClient>;

export async function ensureProfile(
  supabase: SupabaseServiceClient,
  userId: string,
) {
  const { error } = await supabase
    .from("profiles")
    .upsert({ id: userId }, { onConflict: "id" });

  if (error) {
    throw error;
  }
}

export async function exchangePlaidPublicToken(input: {
  institution?: { id?: string; name?: string };
  plaid?: Pick<
    PlaidApi,
    "accountsGet" | "itemPublicTokenExchange" | "transactionsSync"
  >;
  publicToken: string;
  sync?: typeof syncPlaidItem;
  supabase?: SupabaseServiceClient;
  userId: string;
}) {
  const plaid = input.plaid ?? createPlaidClient();
  const supabase = input.supabase ?? createSupabaseServiceClient();

  await ensureProfile(supabase, input.userId);

  const exchange = await plaid.itemPublicTokenExchange({
    public_token: input.publicToken,
  });
  const accessToken = exchange.data.access_token;
  const externalItemId = exchange.data.item_id;
  const accountsResponse = await plaid.accountsGet({
    access_token: accessToken,
  });
  const item = await upsertPlaidItem(supabase, {
    institutionId: accountsResponse.data.item.institution_id ?? null,
    institutionName:
      accountsResponse.data.item.institution_name ??
      input.institution?.name ??
      null,
    plaidItemExternalId: externalItemId,
    userId: input.userId,
  });

  await upsertPlaidItemSecret(supabase, {
    accessToken,
    plaidItemId: item.id,
  });
  const accountCount = await upsertPlaidAccounts(
    supabase,
    accountsResponse.data.accounts,
    { plaidItemId: item.id, userId: input.userId },
  );

  await writeAuditLog(supabase, {
    action: "plaid.item.exchanged",
    entity_id: item.id,
    entity_type: "plaid_item",
    metadata: toJson({
      accountCount,
      plaidItemExternalId: externalItemId,
      requestId: exchange.data.request_id,
    }),
    user_id: input.userId,
  });

  let initialSync: PlaidSyncResult | null = null;

  try {
    initialSync = await (input.sync ?? syncPlaidItem)(item.id, {
      plaid,
      supabase,
    });
  } catch (error) {
    await writeAuditLog(supabase, {
      action: "plaid.item.initial_sync_deferred",
      entity_id: item.id,
      entity_type: "plaid_item",
      metadata: toJson({
        message: error instanceof Error ? error.message : "Unknown error",
      }),
      user_id: input.userId,
    });
  }

  return {
    accountCount,
    externalItemId,
    initialSync,
    itemId: item.id,
    requestId: exchange.data.request_id,
  };
}

export async function getUserPlaidItems(
  supabase: SupabaseServiceClient,
  userId: string,
) {
  const { data, error } = await supabase
    .from("plaid_items")
    .select(
      "id, institution_id, institution_name, item_error_at, item_error_code, item_error_message, last_webhook_at, needs_update, status, transactions_last_synced_at",
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (error) {
    throw error;
  }

  return data;
}

export async function getUserPlaidItem(
  supabase: SupabaseServiceClient,
  input: { itemId: string; userId: string },
) {
  const { data, error } = await supabase
    .from("plaid_items")
    .select("id, plaid_item_id, status, sync_cursor, user_id")
    .eq("id", input.itemId)
    .eq("user_id", input.userId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}

export async function disconnectPlaidItem(input: {
  itemId: string;
  plaid?: Pick<PlaidApi, "itemRemove">;
  supabase?: SupabaseServiceClient;
  userId: string;
}) {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const item = await getUserPlaidItem(supabase, input);
  if (!item) return null;

  const { data: secret, error: secretError } = await supabase
    .from("plaid_item_secrets")
    .select("access_token")
    .eq("plaid_item_id", item.id)
    .maybeSingle();
  if (secretError) throw secretError;
  if (!secret) {
    if (item.status === "revoked") return { itemId: item.id };
    throw new Error("Plaid item access token is missing.");
  }

  let requestId: string | null = null;
  try {
    const response = await (input.plaid ?? createPlaidClient()).itemRemove({
      access_token: secret.access_token,
    });
    requestId = response.data.request_id;
  } catch (error) {
    // Plaid reports this when the item was already removed, including on retry.
    if (getPlaidErrorCode(error) !== "ITEM_NOT_FOUND") throw error;
  }

  await updatePlaidItem(supabase, item.id, {
    item_error_at: null,
    item_error_code: null,
    item_error_message: null,
    needs_update: false,
    status: "revoked",
  });
  await writeAuditLog(supabase, {
    action: "plaid.item.disconnected",
    entity_id: item.id,
    entity_type: "plaid_item",
    metadata: toJson({ requestId }),
    user_id: input.userId,
  });
  const { error: deleteError } = await supabase
    .from("plaid_item_secrets")
    .delete()
    .eq("plaid_item_id", item.id);
  if (deleteError) throw deleteError;
  return { itemId: item.id };
}

export async function getPlaidAccessToken(
  supabase: SupabaseServiceClient,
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

export async function confirmPlaidItemRecovery(input: {
  itemId: string;
  plaid?: Pick<PlaidApi, "itemGet" | "transactionsSync">;
  supabase?: SupabaseServiceClient;
  userId: string;
}) {
  const plaid = input.plaid ?? createPlaidClient();
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const item = await getUserPlaidItem(supabase, input);

  if (!item) {
    return null;
  }

  const accessToken = await getPlaidAccessToken(supabase, item.id);
  const response = await plaid.itemGet({ access_token: accessToken });
  const itemError = response.data.item.error;

  if (itemError) {
    const update: TablesUpdate<"plaid_items"> = {
      item_error_at: new Date().toISOString(),
      item_error_code: itemError.error_code,
      item_error_message: itemError.error_message,
      needs_update: true,
      status: "error",
    };

    await updatePlaidItem(supabase, item.id, update);
    return { recovered: false, sync: null };
  }

  await updatePlaidItem(supabase, item.id, {
    item_error_at: null,
    item_error_code: null,
    item_error_message: null,
    needs_update: false,
    status: "active",
  });
  await writeAuditLog(supabase, {
    action: "plaid.item.recovered",
    entity_id: item.id,
    entity_type: "plaid_item",
    metadata: toJson({ requestId: response.data.request_id }),
    user_id: input.userId,
  });

  let sync = null;

  try {
    sync = await syncPlaidItem(item.id, { plaid, supabase });
  } catch (error) {
    if (!(error instanceof PlaidSyncBusyError)) {
      throw error;
    }
  }

  return { recovered: true, sync };
}

async function upsertPlaidItem(
  supabase: SupabaseServiceClient,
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
        history_requested_days: 90,
        item_error_at: null,
        item_error_code: null,
        item_error_message: null,
        needs_update: false,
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
  supabase: SupabaseServiceClient,
  input: { accessToken: string; plaidItemId: string },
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

async function updatePlaidItem(
  supabase: SupabaseServiceClient,
  itemId: string,
  update: TablesUpdate<"plaid_items">,
) {
  const { error } = await supabase
    .from("plaid_items")
    .update(update)
    .eq("id", itemId);

  if (error) {
    throw error;
  }
}

export async function writeAuditLog(
  supabase: SupabaseServiceClient,
  log: TablesInsert<"audit_logs">,
) {
  const { error } = await supabase.from("audit_logs").insert(log);

  if (error) {
    throw error;
  }
}

export function toJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value ?? {})) as Json;
}
