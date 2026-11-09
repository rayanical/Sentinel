import { createHash, randomUUID } from "node:crypto";
import { parseServerEnv } from "@sentinel/config";
import type { Json, TablesInsert, TablesUpdate } from "@sentinel/db";
import type { PlaidApi } from "plaid";
import { chunks } from "../lib/chunks";
import { createPlaidClient } from "../lib/plaid";
import { createSupabaseServiceClient } from "../lib/supabase";
import {
  classifyBaselineTiming,
  historicalPullComplete,
} from "./plaid-baseline";
import {
  finalizeProactiveInvestigationBatch,
  proactiveDedupeKey,
  stageProactiveInvestigationBatch,
} from "./proactive-investigations";
import { reconcilePlaidTransactions } from "./wallet-reconciliation";

const SYNC_LOCK_SECONDS = 300;
const MAX_PAGINATION_RESTARTS = 3;
const BASELINE_RECOVERY_DELAY_MS = 300_000;

type SupabaseServiceClient = ReturnType<typeof createSupabaseServiceClient>;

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
  sentinel_demo_context?: boolean;
  sentinel_baseline_timing?:
    | "before_connection"
    | "after_connection"
    | "same_day_uncertain";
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

export type PlaidSyncResult = {
  added: number;
  itemId: string;
  modified: number;
  removed: number;
  requestIds: string[];
  proactiveBatches: number;
};

type PlaidSyncPage = {
  accounts: PlaidAccount[];
  added: PlaidTransaction[];
  has_more: boolean;
  modified: PlaidTransaction[];
  next_cursor: string;
  removed: PlaidRemovedTransaction[];
  request_id: string;
  transactions_update_status?: string | null;
};

export class PlaidSyncBusyError extends Error {
  constructor(itemId: string) {
    super(`Plaid Item ${itemId} is already being synced.`);
    this.name = "PlaidSyncBusyError";
  }
}

export async function drainPlaidBaselineSyncs(
  input: {
    supabase?: SupabaseServiceClient;
    sync?: typeof syncPlaidItem;
    now?: Date;
  } = {},
) {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const cutoff = new Date(
    (input.now ?? new Date()).getTime() - BASELINE_RECOVERY_DELAY_MS,
  ).toISOString();
  const { data, error } = await supabase
    .from("plaid_items")
    .select("id")
    .eq("status", "active")
    .is("history_baseline_completed_at", null)
    .lte("created_at", cutoff)
    .or(
      `transactions_last_synced_at.is.null,transactions_last_synced_at.lte.${cutoff}`,
    )
    .order("created_at")
    .limit(5);
  if (error) throw error;
  return Promise.all(
    data.map(async (item) => {
      try {
        await (input.sync ?? syncPlaidItem)(item.id, {
          supabase,
          incrementalWebhook: true,
        });
        return { itemId: item.id, status: "synced" as const };
      } catch (error) {
        return {
          itemId: item.id,
          status:
            error instanceof PlaidSyncBusyError
              ? ("busy" as const)
              : ("failed" as const),
        };
      }
    }),
  );
}

export async function syncPlaidItem(
  itemId: string,
  dependencies: {
    enqueueProactiveBatch?: typeof stageProactiveInvestigationBatch;
    finalizeProactiveBatch?: typeof finalizeProactiveInvestigationBatch;
    incrementalWebhook?: boolean;
    historicalUpdateComplete?: boolean;
    plaid?: Pick<PlaidApi, "transactionsSync">;
    supabase?: SupabaseServiceClient;
  } = {},
): Promise<PlaidSyncResult> {
  const plaid = dependencies.plaid ?? createPlaidClient();
  const supabase = dependencies.supabase ?? createSupabaseServiceClient();
  const lockToken = randomUUID();
  const item = await acquireSyncLease(supabase, itemId, lockToken);

  if (!item) {
    throw new PlaidSyncBusyError(itemId);
  }

  try {
    const { data: baseline, error: baselineError } = await supabase
      .from("plaid_items")
      .select("created_at, history_baseline_completed_at")
      .eq("id", item.id)
      .eq("user_id", item.user_id)
      .single();
    if (baselineError) throw baselineError;
    const bootstrapping = !baseline.history_baseline_completed_at;
    const hadCursor = item.sync_cursor !== null;
    const createProactiveBatch =
      shouldEnqueueProactiveSync(hadCursor, dependencies.incrementalWebhook) &&
      !bootstrapping;
    const pages: PlaidSyncPage[] = [];
    const accessToken = await getAccessToken(supabase, item.id);
    const reconciliation = await reconcilePlaidTransactionPages({
      accessToken,
      initialCursor: item.sync_cursor ?? undefined,
      persistPage: async (page) => {
        pages.push(page);
        await renewSyncLease(supabase, item.id, lockToken);
      },
      onPaginationRestart: () => {
        pages.length = 0;
      },
      plaid,
    });

    await applyDemoTransactionContext(supabase, item.id, item.user_id, pages);
    const changedTransactions =
      createProactiveBatch || bootstrapping
        ? await collectMeaningfullyChangedOutflows(supabase, {
            itemId: item.id,
            pages,
            userId: item.user_id,
          })
        : [];

    if (bootstrapping || createProactiveBatch)
      await rememberBaselineObservations(supabase, {
        itemId: item.id,
        userId: item.user_id,
        connectedAt: baseline.created_at,
        pages,
        changes: changedTransactions,
      });

    const finalTransactions = new Map(
      pages
        .flatMap((page) => [...page.added, ...page.modified])
        .map((transaction) => [transaction.transaction_id, transaction]),
    );
    let batchId: string | null = null;
    let baselineComplete = false;
    if (createProactiveBatch) {
      const batch = await (
        dependencies.enqueueProactiveBatch ?? stageProactiveInvestigationBatch
      )({
        plaidItemId: item.id,
        previousCursor: item.sync_cursor,
        nextCursor: reconciliation.nextCursor,
        transactions: changedTransactions.filter((change) => {
          const transaction = finalTransactions.get(change.plaidTransactionId);
          return transaction?.sentinel_baseline_timing !== "before_connection";
        }),
        userId: item.user_id,
        supabase,
      });
      batchId = batch?.batchId ?? null;
    }

    // Proactive batches are staged from a complete pagination pass so a Plaid
    // restart cannot leave an alert based on a partial delta.
    for (const page of pages) {
      await persistSyncPage(supabase, {
        accounts: page.accounts,
        added: page.added,
        itemId: item.id,
        modified: page.modified,
        removed: page.removed,
        userId: item.user_id,
      });
      await renewSyncLease(supabase, item.id, lockToken);
    }

    if (
      bootstrapping &&
      dependencies.historicalUpdateComplete === true &&
      !historicalPullComplete(
        reconciliation.transactionsUpdateStatus,
        true,
        baseline.created_at,
      )
    ) {
      throw new Error(
        "Plaid historical sync is not ready yet; retry the completion webhook",
      );
    }

    if (
      bootstrapping &&
      historicalPullComplete(
        reconciliation.transactionsUpdateStatus,
        dependencies.historicalUpdateComplete,
        baseline.created_at,
      )
    ) {
      const candidates = await baselineCandidates(
        supabase,
        item.id,
        item.user_id,
      );
      const batch = await (
        dependencies.enqueueProactiveBatch ?? stageProactiveInvestigationBatch
      )({
        plaidItemId: item.id,
        previousCursor: `baseline:${item.id}`,
        nextCursor: "historical-ready",
        transactions: candidates,
        userId: item.user_id,
        supabase,
      });
      if (batch) batchId = batch.batchId;
      baselineComplete = true;
    }

    if (batchId) {
      await (
        dependencies.finalizeProactiveBatch ??
        finalizeProactiveInvestigationBatch
      )({
        batchId,
        plaidItemId: item.id,
        supabase,
        userId: item.user_id,
      });
    }

    await completeSyncLease(supabase, {
      cursor: reconciliation.nextCursor,
      baselineComplete,
      itemId: item.id,
      lockToken,
    });
    await clearTransientItemError(supabase, item.id);
    await writeAuditLog(supabase, {
      action: "plaid.transactions.synced",
      entity_id: item.id,
      entity_type: "plaid_item",
      metadata: toJson(reconciliation),
      user_id: item.user_id,
    });

    return {
      ...reconciliation.totals,
      itemId: item.id,
      requestIds: reconciliation.requestIds,
      proactiveBatches: batchId ? 1 : 0,
    };
  } catch (error) {
    await recordSyncFailure(supabase, item, error);
    throw error;
  } finally {
    await releaseSyncLease(supabase, item.id, lockToken);
  }
}

export async function applyDemoTransactionContext(
  supabase: SupabaseServiceClient,
  itemId: string,
  userId: string,
  pages: PlaidSyncPage[],
) {
  const env = parseServerEnv(process.env);
  if (!env.DEMO_TRANSACTIONS_ENABLED || env.PLAID_ENV !== "sandbox") return;
  const transactions = pages.flatMap((page) => [
    ...page.added,
    ...page.modified,
  ]);
  const markers = transactions.flatMap((transaction) => {
    const marker = transaction.name.match(/\bSDEMO[a-f0-9]{12}\b/i)?.[0];
    return marker ? [marker] : [];
  });
  if (!markers.length) return;
  const { data, error } = await supabase
    .from("demo_transaction_context")
    .select("*")
    .eq("user_id", userId)
    .eq("plaid_item_id", itemId)
    .in("marker", markers);
  if (error) throw error;
  const contexts = new Map(data.map((context) => [context.marker, context]));
  for (const transaction of transactions) {
    const marker = transaction.name.match(/\bSDEMO[a-f0-9]{12}\b/i)?.[0];
    const context = marker && contexts.get(marker);
    if (!context) continue;
    transaction.name = transaction.name.replace(marker, "").trim();
    transaction.merchant_name =
      transaction.merchant_name?.replace(marker, "").trim() || transaction.name;
    transaction.authorized_datetime = context.authorized_at;
    transaction.authorized_date = context.authorized_at.slice(0, 10);
    transaction.location = {
      city: context.city,
      region: context.region,
      country: context.country,
    };
    transaction.payment_channel = context.payment_channel;
    if (context.merchant_website)
      transaction.website = context.merchant_website;
    transaction.sentinel_demo_context = true;
  }
}

export function shouldEnqueueProactiveSync(
  hadCursor: boolean,
  incrementalWebhook = false,
) {
  return hadCursor && incrementalWebhook;
}

export async function reconcilePlaidTransactionPages(input: {
  accessToken: string;
  initialCursor?: string;
  onPaginationRestart?: () => void;
  persistPage: (page: PlaidSyncPage) => Promise<void>;
  plaid: Pick<PlaidApi, "transactionsSync">;
}) {
  const requestIds: string[] = [];
  let paginationRestarts = 0;

  while (true) {
    let cursor = input.initialCursor;
    let hasMore = true;
    const totals = { added: 0, modified: 0, removed: 0 };
    let transactionsUpdateStatus: string | null = null;

    try {
      while (hasMore) {
        const response = await input.plaid.transactionsSync({
          access_token: input.accessToken,
          count: 500,
          cursor,
        });
        const page = response.data;
        transactionsUpdateStatus =
          page.transactions_update_status ?? transactionsUpdateStatus;

        requestIds.push(page.request_id);
        await input.persistPage(page);
        totals.added += page.added.length;
        totals.modified += page.modified.length;
        totals.removed += page.removed.length;
        cursor = page.next_cursor;
        hasMore = page.has_more;
      }

      return {
        nextCursor: cursor ?? null,
        paginationRestarts,
        requestIds,
        transactionsUpdateStatus,
        totals,
      };
    } catch (error) {
      if (
        getPlaidErrorCode(error) ===
          "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" &&
        paginationRestarts < MAX_PAGINATION_RESTARTS
      ) {
        paginationRestarts += 1;
        input.onPaginationRestart?.();
        continue;
      }

      throw error;
    }
  }
}

type PlaidTransactionChange = {
  changeType: "added" | "meaningfully_modified";
  fingerprint: string;
  lineageKey: string;
  plaidTransactionId: string;
};

async function rememberBaselineObservations(
  supabase: SupabaseServiceClient,
  input: {
    itemId: string;
    userId: string;
    connectedAt: string;
    pages: PlaidSyncPage[];
    changes: PlaidTransactionChange[];
  },
) {
  const transactions = new Map<string, PlaidTransaction>();
  for (const page of input.pages) {
    for (const transaction of [...page.added, ...page.modified])
      transactions.set(transaction.transaction_id, transaction);
    for (const row of page.removed) {
      transactions.delete(row.transaction_id);
    }
  }
  const lookupIds = [
    ...new Set([
      ...input.changes.map((change) => change.plaidTransactionId),
      ...[...transactions.values()].flatMap((transaction) =>
        transaction.pending_transaction_id
          ? [transaction.pending_transaction_id]
          : [],
      ),
    ]),
  ];
  const prior = new Map<string, string>();
  for (const ids of chunks(lookupIds)) {
    const { data, error } = await supabase
      .from("plaid_baseline_candidates")
      .select("plaid_transaction_id,timing")
      .eq("plaid_item_id", input.itemId)
      .eq("user_id", input.userId)
      .in("plaid_transaction_id", ids);
    if (error) throw error;
    for (const row of data) prior.set(row.plaid_transaction_id, row.timing);
  }
  const rows = input.changes.flatMap((change) => {
    const transaction = transactions.get(change.plaidTransactionId);
    if (!transaction) return [];
    const previous =
      prior.get(transaction.pending_transaction_id ?? "") ??
      prior.get(transaction.transaction_id);
    const timing =
      previous === "before_connection"
        ? "before_connection"
        : classifyBaselineTiming({
            connectedAt: input.connectedAt,
            authorizedDatetime: transaction.authorized_datetime,
            authorizedDate: transaction.authorized_date,
            transactionDate: transaction.date,
          });
    transaction.sentinel_baseline_timing = timing;
    return [
      {
        user_id: input.userId,
        plaid_item_id: input.itemId,
        plaid_transaction_id: change.plaidTransactionId,
        lineage_key: change.lineageKey,
        fingerprint: change.fingerprint,
        change_type: change.changeType,
        timing,
      },
    ];
  });
  for (const rowsChunk of chunks(rows)) {
    const { error } = await supabase
      .from("plaid_baseline_candidates")
      .upsert(rowsChunk, { onConflict: "plaid_item_id,plaid_transaction_id" });
    if (error) throw error;
  }
}

async function baselineCandidates(
  supabase: SupabaseServiceClient,
  itemId: string,
  userId: string,
): Promise<PlaidTransactionChange[]> {
  const rows: Array<{
    plaid_transaction_id: string;
    lineage_key: string;
    fingerprint: string;
    change_type: string;
  }> = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase
      .from("plaid_baseline_candidates")
      .select("plaid_transaction_id,lineage_key,fingerprint,change_type")
      .eq("plaid_item_id", itemId)
      .eq("user_id", userId)
      .neq("timing", "before_connection")
      .order("plaid_transaction_id")
      .range(offset, offset + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  const active = new Set<string>();
  for (const ids of chunks(rows.map((row) => row.plaid_transaction_id))) {
    const { data, error } = await supabase
      .from("transactions")
      .select("plaid_transaction_id")
      .eq("plaid_item_id", itemId)
      .eq("user_id", userId)
      .is("removed_at", null)
      .in("plaid_transaction_id", ids);
    if (error) throw error;
    for (const row of data) active.add(row.plaid_transaction_id);
  }
  return rows
    .filter((row) => active.has(row.plaid_transaction_id))
    .map((row) => ({
      plaidTransactionId: row.plaid_transaction_id,
      lineageKey: row.lineage_key,
      fingerprint: row.fingerprint,
      changeType:
        row.change_type === "added" ? "added" : "meaningfully_modified",
    }));
}

export function proactiveTransactionFingerprint(input: {
  amount: number | string;
  authorized_date?: string | null;
  authorized_datetime?: string | null;
  category?: unknown;
  date: string;
  datetime?: string | null;
  iso_currency_code?: string | null;
  unofficial_currency_code?: string | null;
  merchant_name?: string | null;
  metadata?: unknown;
  name: string;
  payment_channel?: string | null;
  pending?: boolean | null;
  personal_finance_category?: unknown;
  location?: unknown;
  transaction_code?: string | null;
  website?: string | null;
}) {
  const metadata = objectRecord(input.metadata);
  const location = objectRecord(input.location);
  const hashInput = [
    Number(input.amount).toString(),
    input.iso_currency_code ?? input.unofficial_currency_code ?? null,
    normalizedText(input.merchant_name),
    normalizedText(input.name),
    input.date,
    input.datetime ?? null,
    input.authorized_date ?? null,
    input.authorized_datetime ?? null,
    Boolean(input.pending),
    stringArray(input.category).map(normalizedText).sort(),
    input.payment_channel ?? null,
    [location.city, location.region ?? location.state, location.country]
      .map((value) => normalizedText(typeof value === "string" ? value : null))
      .filter((value) => value !== null),
    stableValue(input.personal_finance_category),
    input.transaction_code ?? metadata.transactionCode ?? null,
    input.website ?? metadata.website ?? null,
  ];
  return createHash("sha256").update(JSON.stringify(hashInput)).digest("hex");
}

async function collectMeaningfullyChangedOutflows(
  supabase: SupabaseServiceClient,
  input: { itemId: string; pages: PlaidSyncPage[]; userId: string },
): Promise<PlaidTransactionChange[]> {
  const finalEvents = new Map<
    string,
    {
      transaction: PlaidTransaction;
      changeType: "added" | "meaningfully_modified";
    }
  >();
  for (const page of input.pages) {
    for (const transaction of page.added) {
      finalEvents.set(transaction.transaction_id, {
        transaction,
        changeType: "added",
      });
    }
    for (const transaction of page.modified) {
      const previous = finalEvents.get(transaction.transaction_id);
      finalEvents.set(transaction.transaction_id, {
        transaction,
        changeType:
          previous?.changeType === "added" ? "added" : "meaningfully_modified",
      });
    }
    for (const removed of page.removed)
      finalEvents.delete(removed.transaction_id);
  }

  const events = [...finalEvents.values()].filter(
    ({ transaction }) => transaction.amount > 0,
  );
  if (events.length === 0) return [];
  const baselinePendingIds = [
    ...new Set(
      events.flatMap(({ transaction }) =>
        transaction.pending_transaction_id
          ? [transaction.pending_transaction_id]
          : [],
      ),
    ),
  ];
  const historicalPending = new Set<string>();
  for (const chunk of chunks(baselinePendingIds)) {
    const { data, error } = await supabase
      .from("plaid_baseline_candidates")
      .select("plaid_transaction_id")
      .eq("user_id", input.userId)
      .eq("plaid_item_id", input.itemId)
      .eq("timing", "before_connection")
      .in("plaid_transaction_id", chunk);
    if (error) throw error;
    for (const row of data) historicalPending.add(row.plaid_transaction_id);
  }
  const ids = events.map(({ transaction }) => transaction.transaction_id);
  const beforeById = new Map<
    string,
    Parameters<typeof proactiveTransactionFingerprint>[0] & {
      removed_at: string | null;
    }
  >();
  for (const chunk of chunks(ids)) {
    const { data: before, error } = await supabase
      .from("transactions")
      .select(
        "plaid_transaction_id, amount, merchant_name, name, iso_currency_code, unofficial_currency_code, date, datetime, authorized_date, authorized_datetime, pending, category, payment_channel, location, personal_finance_category, metadata, removed_at",
      )
      .eq("user_id", input.userId)
      .eq("plaid_item_id", input.itemId)
      .in("plaid_transaction_id", chunk);
    if (error) throw error;
    for (const row of before) beforeById.set(row.plaid_transaction_id, row);
  }

  const changes: PlaidTransactionChange[] = [];
  for (const { transaction, changeType } of events) {
    if (
      transaction.pending_transaction_id &&
      historicalPending.has(transaction.pending_transaction_id)
    )
      continue;
    const current = proactiveTransactionFingerprint(transaction);
    const old = beforeById.get(transaction.transaction_id);
    if (
      changeType === "meaningfully_modified" &&
      old &&
      old.removed_at === null &&
      proactiveTransactionFingerprint(old) === current
    )
      continue;

    changes.push({
      changeType,
      fingerprint: current,
      lineageKey: proactiveDedupeKey({
        metadata: { pendingTransactionId: transaction.pending_transaction_id },
        plaid_transaction_id: transaction.transaction_id,
      }),
      plaidTransactionId: transaction.transaction_id,
    });
  }
  return changes;
}

function objectRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizedText(value: string | null | undefined) {
  return value?.trim().replace(/\s+/g, " ").toLowerCase() ?? null;
}

function stringArray(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, stableValue(item)]),
    );
  return value ?? null;
}

export function getPlaidErrorCode(error: unknown) {
  if (!error || typeof error !== "object") {
    return null;
  }

  const directCode = "error_code" in error ? error.error_code : null;

  if (typeof directCode === "string") {
    return directCode;
  }

  if (
    "response" in error &&
    error.response &&
    typeof error.response === "object"
  ) {
    const response = error.response;

    if (
      "data" in response &&
      response.data &&
      typeof response.data === "object"
    ) {
      const data = response.data;

      if ("error_code" in data && typeof data.error_code === "string") {
        return data.error_code;
      }
    }
  }

  return null;
}

export function getPlaidErrorMessage(error: unknown) {
  if (!error || typeof error !== "object") {
    return null;
  }

  if (
    "response" in error &&
    error.response &&
    typeof error.response === "object" &&
    "data" in error.response &&
    error.response.data &&
    typeof error.response.data === "object"
  ) {
    const data = error.response.data;

    if ("display_message" in data && typeof data.display_message === "string") {
      return data.display_message;
    }

    if ("error_message" in data && typeof data.error_message === "string") {
      return data.error_message;
    }
  }

  return null;
}

async function acquireSyncLease(
  supabase: SupabaseServiceClient,
  itemId: string,
  lockToken: string,
) {
  const expiresAt = new Date(
    Date.now() + SYNC_LOCK_SECONDS * 1000,
  ).toISOString();
  const { data, error } = await supabase.rpc("acquire_plaid_sync_lock", {
    p_item_id: itemId,
    p_lock_expires_at: expiresAt,
    p_lock_token: lockToken,
  });

  if (error) {
    throw error;
  }

  return data[0] ?? null;
}

async function completeSyncLease(
  supabase: SupabaseServiceClient,
  input: {
    cursor: string | null;
    itemId: string;
    lockToken: string;
    baselineComplete?: boolean;
  },
) {
  const { data, error } = await supabase
    .from("plaid_items")
    .update({
      sync_cursor: input.cursor,
      sync_lock_expires_at: null,
      sync_lock_token: null,
      transactions_last_synced_at: new Date().toISOString(),
      ...(input.baselineComplete
        ? { history_baseline_completed_at: new Date().toISOString() }
        : {}),
    })
    .eq("id", input.itemId)
    .eq("sync_lock_token", input.lockToken)
    .select("id")
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!data) {
    throw new Error(`Lost Plaid sync lease for Item ${input.itemId}.`);
  }
}

async function renewSyncLease(
  supabase: SupabaseServiceClient,
  itemId: string,
  lockToken: string,
) {
  const { data, error } = await supabase
    .from("plaid_items")
    .update({
      sync_lock_expires_at: new Date(
        Date.now() + SYNC_LOCK_SECONDS * 1000,
      ).toISOString(),
    })
    .eq("id", itemId)
    .eq("sync_lock_token", lockToken)
    .select("id")
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!data) {
    throw new Error(`Lost Plaid sync lease for Item ${itemId}.`);
  }
}

async function releaseSyncLease(
  supabase: SupabaseServiceClient,
  itemId: string,
  lockToken: string,
) {
  const { error } = await supabase
    .from("plaid_items")
    .update({ sync_lock_expires_at: null, sync_lock_token: null })
    .eq("id", itemId)
    .eq("sync_lock_token", lockToken);

  if (error) {
    console.error("Failed to release Plaid sync lease", { itemId, error });
  }
}

async function clearTransientItemError(
  supabase: SupabaseServiceClient,
  itemId: string,
) {
  const { error } = await supabase
    .from("plaid_items")
    .update({
      item_error_at: null,
      item_error_code: null,
      item_error_message: null,
      status: "active",
    })
    .eq("id", itemId)
    .eq("status", "error")
    .eq("needs_update", false);

  if (error) {
    throw error;
  }
}

async function getAccessToken(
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

async function persistSyncPage(
  supabase: SupabaseServiceClient,
  input: {
    accounts: PlaidAccount[];
    added: PlaidTransaction[];
    itemId: string;
    modified: PlaidTransaction[];
    removed: PlaidRemovedTransaction[];
    userId: string;
  },
) {
  await upsertPlaidAccounts(supabase, input.accounts, {
    plaidItemId: input.itemId,
    userId: input.userId,
  });
  const accountIds = await getPlaidAccountIds(supabase, {
    plaidItemId: input.itemId,
    userId: input.userId,
  });

  await upsertTransactions(supabase, input.added, {
    accountIds,
    plaidItemId: input.itemId,
    userId: input.userId,
  });
  await upsertTransactions(supabase, input.modified, {
    accountIds,
    plaidItemId: input.itemId,
    userId: input.userId,
  });
  await markSupersededPendingTransactions(
    supabase,
    [...input.added, ...input.modified],
    {
      plaidItemId: input.itemId,
      userId: input.userId,
    },
  );
  await markRemovedTransactions(supabase, input.removed, input.userId);
  await reconcilePlaidTransactions(supabase, {
    plaidTransactionIds: [...input.added, ...input.modified].map(
      (transaction) => transaction.transaction_id,
    ),
    userId: input.userId,
  });
}

function mapPlaidAccount(
  account: PlaidAccount,
  input: { plaidItemId: string; userId: string },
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

export async function upsertPlaidAccounts(
  supabase: SupabaseServiceClient,
  accounts: PlaidAccount[],
  input: { plaidItemId: string; userId: string },
) {
  if (accounts.length === 0) {
    return 0;
  }

  const { error } = await supabase.from("plaid_accounts").upsert(
    accounts.map((account) => mapPlaidAccount(account, input)),
    {
      onConflict: "plaid_account_id",
    },
  );

  if (error) {
    throw error;
  }

  return accounts.length;
}

async function getPlaidAccountIds(
  supabase: SupabaseServiceClient,
  input: { plaidItemId: string; userId: string },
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
      ...(transaction.sentinel_baseline_timing
        ? { baselineTiming: transaction.sentinel_baseline_timing }
        : {}),
      ...(transaction.sentinel_demo_context
        ? { simulatedTransactionContext: true }
        : {}),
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
  supabase: SupabaseServiceClient,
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
  supabase: SupabaseServiceClient,
  transactions: PlaidRemovedTransaction[],
  userId: string,
) {
  const ids = transactions.map((transaction) => transaction.transaction_id);

  if (ids.length === 0) {
    return;
  }

  const removedAt = new Date().toISOString();
  for (const chunk of chunks(ids)) {
    const { error } = await supabase
      .from("transactions")
      .update({ removed_at: removedAt })
      .eq("user_id", userId)
      .in("plaid_transaction_id", chunk);
    if (error) throw error;
  }
}

export function getSupersededPendingTransactionIds(
  transactions: Array<{
    pending?: boolean | null;
    pending_transaction_id?: string | null;
  }>,
) {
  return [
    ...new Set(
      transactions.flatMap((transaction) =>
        transaction.pending || !transaction.pending_transaction_id
          ? []
          : [transaction.pending_transaction_id],
      ),
    ),
  ];
}

async function markSupersededPendingTransactions(
  supabase: SupabaseServiceClient,
  transactions: PlaidTransaction[],
  input: { plaidItemId: string; userId: string },
) {
  const pendingTransactionIds =
    getSupersededPendingTransactionIds(transactions);

  if (pendingTransactionIds.length === 0) {
    return;
  }

  const removedAt = new Date().toISOString();
  for (const chunk of chunks(pendingTransactionIds)) {
    const { error } = await supabase
      .from("transactions")
      .update({ removed_at: removedAt })
      .eq("user_id", input.userId)
      .eq("plaid_item_id", input.plaidItemId)
      .eq("pending", true)
      .is("removed_at", null)
      .in("plaid_transaction_id", chunk);
    if (error) throw error;
  }
}

async function recordSyncFailure(
  supabase: SupabaseServiceClient,
  item: { id: string; user_id: string },
  error: unknown,
) {
  const errorCode = getPlaidErrorCode(error);
  const message = error instanceof Error ? error.message : "Unknown sync error";
  const itemUpdate: TablesUpdate<"plaid_items"> = {};

  if (errorCode === "ITEM_LOGIN_REQUIRED") {
    itemUpdate.item_error_at = new Date().toISOString();
    itemUpdate.item_error_code = errorCode;
    itemUpdate.item_error_message = message;
    itemUpdate.needs_update = true;
    itemUpdate.status = "error";
  }

  if (Object.keys(itemUpdate).length > 0) {
    await supabase.from("plaid_items").update(itemUpdate).eq("id", item.id);
  }

  await writeAuditLog(supabase, {
    action: "plaid.transactions.sync_failed",
    entity_id: item.id,
    entity_type: "plaid_item",
    metadata: toJson({ errorCode, message }),
    user_id: item.user_id,
  });
}

async function writeAuditLog(
  supabase: SupabaseServiceClient,
  log: TablesInsert<"audit_logs">,
) {
  const { error } = await supabase.from("audit_logs").insert(log);

  if (error) {
    throw error;
  }
}

function toJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value ?? {})) as Json;
}

function toNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
