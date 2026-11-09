import { createHash, randomUUID } from "node:crypto";
import { parseServerEnv } from "@sentinel/config";
import type { Json, Tables } from "@sentinel/db";
import {
  type CompleteProactiveBatchInput,
  completeProactiveBatchInputSchema,
  getProactiveBatchStatusOutputSchema,
  investigationResultSchema,
  MAX_PROACTIVE_BATCH_ITEMS,
  type ProactiveBatchDecision,
  proactiveBatchContextSchema,
  proactiveBatchDecisionSchema,
  proactiveBatchTriageFindingSchema,
  type RecordBatchTriageInput,
  recordBatchTriageInputSchema,
} from "@sentinel/schemas";
import { respondToFreshAgentSession } from "../lib/agent-response";
import { chunks } from "../lib/chunks";
import {
  type InvestigationBatchAlertCase,
  sendInvestigationBatchAlert,
} from "../lib/native-telegram";
import { createSupabaseServiceClient } from "../lib/supabase";
import { getInvestigationTransactionSnapshots } from "./investigations";
import { toJson, writeAuditLog } from "./plaid-items";
import { getWalletEvidence } from "./wallet-evidence";

const LEASE_SECONDS = 900;
const MAX_ATTEMPTS = 3;
const MAX_PARALLEL_BATCHES = 3;
type Supabase = ReturnType<typeof createSupabaseServiceClient>;
type Batch = Tables<"proactive_investigation_batches">;
type EveSessionState = NonNullable<
  Parameters<typeof respondToFreshAgentSession>[0]["eveSessionState"]
>;

export class ProactiveBatchError extends Error {
  constructor(
    public readonly kind: "not_found" | "conflict" | "database",
    message: string,
  ) {
    super(message);
  }
}

export function isProactiveEligible(transaction: {
  amount: number;
  removed_at: string | null;
}) {
  return transaction.amount > 0 && !transaction.removed_at;
}

export function proactiveDedupeKey(transaction: {
  metadata: unknown;
  plaid_transaction_id: string;
}) {
  if (
    transaction.metadata &&
    typeof transaction.metadata === "object" &&
    !Array.isArray(transaction.metadata)
  ) {
    const pendingId = (transaction.metadata as Record<string, unknown>)
      .pendingTransactionId;
    if (typeof pendingId === "string" && pendingId.length > 0) return pendingId;
  }
  return transaction.plaid_transaction_id;
}

export function shouldNotifyProactiveAssessment(
  assessment: Tables<"investigations">["assessment"],
) {
  return (
    assessment === "concerning" || assessment === "needs_user_confirmation"
  );
}

export function proactiveSyncKeys(
  previousCursor: string | null,
  nextCursor: string | null,
) {
  const cursorStartKey = createHash("sha256")
    .update(JSON.stringify(["sentinel-plaid-cursor-v1", previousCursor]))
    .digest("hex");
  const syncKey = createHash("sha256")
    .update(
      JSON.stringify(["sentinel-plaid-sync-v1", previousCursor, nextCursor]),
    )
    .digest("hex");
  return { cursorStartKey, syncKey };
}

export async function supersedeStagingProactiveInvestigationBatches(input: {
  plaidItemId: string;
  previousCursor: string | null;
  exceptSyncKey?: string;
  supabase?: Supabase;
}) {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const { cursorStartKey } = proactiveSyncKeys(input.previousCursor, null);
  let query = supabase
    .from("proactive_investigation_batches")
    .update({
      status: "superseded",
      completed_at: new Date().toISOString(),
      delivery_status: "suppressed",
      failure_code: null,
    })
    .eq("plaid_item_id", input.plaidItemId)
    .eq("cursor_start_key", cursorStartKey)
    .eq("status", "staging");
  if (input.exceptSyncKey) query = query.neq("sync_key", input.exceptSyncKey);
  const { error } = await query;
  if (error) throw error;
}

export async function stageProactiveInvestigationBatch(input: {
  plaidItemId: string;
  previousCursor: string | null;
  nextCursor: string | null;
  transactions: Array<{
    changeType: "added" | "meaningfully_modified";
    fingerprint: string;
    lineageKey: string;
    plaidTransactionId: string;
  }>;
  userId: string;
  supabase?: Supabase;
}): Promise<{ batchId: string } | null> {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const { cursorStartKey, syncKey } = proactiveSyncKeys(
    input.previousCursor,
    input.nextCursor,
  );
  await supersedeStagingProactiveInvestigationBatches({
    plaidItemId: input.plaidItemId,
    previousCursor: input.previousCursor,
    exceptSyncKey: syncKey,
    supabase,
  });

  if (!parseServerEnv(process.env).PROACTIVE_INVESTIGATIONS_ENABLED) {
    await supersedeStagingProactiveInvestigationBatches({
      plaidItemId: input.plaidItemId,
      previousCursor: input.previousCursor,
      supabase,
    });
    return null;
  }
  if (input.transactions.length > MAX_PROACTIVE_BATCH_ITEMS)
    throw new ProactiveBatchError(
      "conflict",
      `A Plaid sync has more than ${MAX_PROACTIVE_BATCH_ITEMS} proactive transactions`,
    );

  const { data: existingBatch, error: existingError } = await supabase
    .from("proactive_investigation_batches")
    .select("id, status")
    .eq("plaid_item_id", input.plaidItemId)
    .eq("sync_key", syncKey)
    .maybeSingle();
  if (existingError) throw existingError;
  let existing = existingBatch;
  if (existing && existing.status !== "staging") return null;
  if (input.transactions.length === 0)
    return existing ? { batchId: existing.id } : null;

  let batchId = existing?.id ?? randomUUID();
  if (!existing) {
    const { error } = await supabase
      .from("proactive_investigation_batches")
      .insert({
        id: batchId,
        user_id: input.userId,
        plaid_item_id: input.plaidItemId,
        cursor_start_key: cursorStartKey,
        sync_key: syncKey,
        status: "staging",
      });
    if (error) {
      if (error.code !== "23505") throw error;
      const { data: racedBatch, error: racedError } = await supabase
        .from("proactive_investigation_batches")
        .select("id, status")
        .eq("plaid_item_id", input.plaidItemId)
        .eq("sync_key", syncKey)
        .single();
      if (racedError) throw racedError;
      if (racedBatch.status !== "staging") return null;
      existing = racedBatch;
      batchId = racedBatch.id;
    } else {
      existing = { id: batchId, status: "staging" };
    }
  }

  if (!existing)
    throw new ProactiveBatchError("database", "Batch could not be staged");
  const lineages = [
    ...new Set(input.transactions.map((item) => item.lineageKey)),
  ];
  const priorItems: Array<
    Pick<
      Tables<"proactive_investigation_batch_items">,
      "batch_id" | "lineage_key" | "plaid_transaction_id" | "status"
    >
  > = [];
  for (const chunk of chunks(lineages)) {
    const { data, error } = await supabase
      .from("proactive_investigation_batch_items")
      .select("batch_id, lineage_key, plaid_transaction_id, status")
      .in("lineage_key", chunk)
      .neq("batch_id", batchId)
      .limit(2_000);
    if (error) throw error;
    priorItems.push(...data);
  }
  const priorBatchIds = [...new Set(priorItems.map((item) => item.batch_id))];
  const scopedPriorBatchIds = new Set<string>();
  for (const chunk of chunks(priorBatchIds)) {
    const { data, error } = await supabase
      .from("proactive_investigation_batches")
      .select("id")
      .eq("plaid_item_id", input.plaidItemId)
      .eq("user_id", input.userId)
      .in("id", chunk);
    if (error) throw error;
    for (const batch of data) scopedPriorBatchIds.add(batch.id);
  }
  const currentIdsByLineage = new Map<string, Set<string>>();
  for (const item of input.transactions) {
    const ids = currentIdsByLineage.get(item.lineageKey) ?? new Set<string>();
    ids.add(item.plaidTransactionId);
    currentIdsByLineage.set(item.lineageKey, ids);
  }
  const previouslyHandledLineages = new Set<string>();
  for (const item of priorItems ?? []) {
    if (
      item.lineage_key &&
      scopedPriorBatchIds.has(item.batch_id) &&
      item.status !== "staging" &&
      !currentIdsByLineage.get(item.lineage_key)?.has(item.plaid_transaction_id)
    ) {
      previouslyHandledLineages.add(item.lineage_key);
    }
  }
  const items = input.transactions
    .filter((item) => !previouslyHandledLineages.has(item.lineageKey))
    .map((item) => ({
      batch_id: batchId,
      plaid_transaction_id: item.plaidTransactionId,
      lineage_key: item.lineageKey,
      fingerprint: item.fingerprint,
      change_type: item.changeType,
      status: "staging",
    }));
  if (items.length === 0) {
    await supabase
      .from("proactive_investigation_batches")
      .update({
        status: "superseded",
        completed_at: new Date().toISOString(),
        delivery_status: "suppressed",
      })
      .eq("id", batchId)
      .eq("status", "staging");
    return null;
  }

  const { error: itemError } = await supabase
    .from("proactive_investigation_batch_items")
    .upsert(items, {
      onConflict: "batch_id,plaid_transaction_id",
      ignoreDuplicates: true,
    });
  if (itemError) throw itemError;
  await audit(supabase, input.userId, "proactive.batch.staged", batchId, {
    itemCount: items.length,
    operation: "stage",
  });
  return { batchId };
}

export async function finalizeProactiveInvestigationBatch(input: {
  batchId: string;
  plaidItemId: string;
  userId: string;
  supabase?: Supabase;
}) {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const { data: batch, error: batchError } = await supabase
    .from("proactive_investigation_batches")
    .select("id, status, plaid_item_id, user_id")
    .eq("id", input.batchId)
    .eq("user_id", input.userId)
    .eq("plaid_item_id", input.plaidItemId)
    .maybeSingle();
  if (batchError) throw batchError;
  if (!batch) throw new ProactiveBatchError("not_found", "Batch not found");
  if (batch.status !== "staging") return;

  const { data: staged, error: stagedError } = await supabase
    .from("proactive_investigation_batch_items")
    .select("plaid_transaction_id")
    .eq("batch_id", batch.id)
    .eq("status", "staging");
  if (stagedError) throw stagedError;
  if (!staged?.length) {
    const { error } = await supabase
      .from("proactive_investigation_batches")
      .update({
        status: "superseded",
        completed_at: new Date().toISOString(),
        delivery_status: "suppressed",
      })
      .eq("id", batch.id)
      .eq("status", "staging");
    if (error) throw error;
    return;
  }

  const plaidIds = staged.map((item) => item.plaid_transaction_id);
  const transactionIdByPlaidId = new Map<string, string>();
  for (const chunk of chunks(plaidIds)) {
    const { data: transactions, error } = await supabase
      .from("transactions")
      .select("id, plaid_transaction_id")
      .eq("user_id", input.userId)
      .eq("plaid_item_id", input.plaidItemId)
      .in("plaid_transaction_id", chunk);
    if (error) throw error;
    for (const transaction of transactions)
      transactionIdByPlaidId.set(
        transaction.plaid_transaction_id,
        transaction.id,
      );
  }
  const transactionIds = [...new Set(transactionIdByPlaidId.values())];
  const snapshots = await getInvestigationTransactionSnapshots({
    supabase,
    userId: input.userId,
    transactionIds,
    includeRemoved: true,
  });
  const snapshotById = new Map(
    snapshots.map((snapshot) => [snapshot.id, snapshot]),
  );

  for (const item of staged) {
    const transactionId = transactionIdByPlaidId.get(item.plaid_transaction_id);
    const snapshot = transactionId ? snapshotById.get(transactionId) : null;
    if (!transactionId || !snapshot)
      throw new ProactiveBatchError(
        "database",
        "Synced transaction could not be attached to its batch",
      );
    const { error } = await supabase
      .from("proactive_investigation_batch_items")
      .update({
        transaction_id: transactionId,
        transaction_snapshot: toJson(snapshot),
        status: "queued",
      })
      .eq("batch_id", batch.id)
      .eq("plaid_transaction_id", item.plaid_transaction_id)
      .eq("status", "staging");
    if (error) throw error;
  }

  const { error: updateError } = await supabase
    .from("proactive_investigation_batches")
    .update({ status: "queued" })
    .eq("id", batch.id)
    .eq("status", "staging");
  if (updateError) throw updateError;
}

export async function getProactiveBatchContext(input: {
  batchId: string;
  sessionId: string;
  userId: string;
  supabase?: Supabase;
}) {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const batch = await loadAuthorizedRunningBatch(input);
  const {
    data: items,
    count,
    error,
  } = await supabase
    .from("proactive_investigation_batch_items")
    .select(
      "transaction_id, transaction_snapshot, change_type, status, investigation_id, finding",
      { count: "exact" },
    )
    .eq("batch_id", batch.id)
    .order("created_at", { ascending: true });
  if (error) throw error;
  if (count !== items.length || count > MAX_PROACTIVE_BATCH_ITEMS)
    throw new ProactiveBatchError(
      "conflict",
      "The proactive batch is too large to load safely",
    );
  const caseIds = (items ?? [])
    .map((item) => item.investigation_id)
    .filter((id): id is string => id !== null);
  const cases = caseIds.length
    ? await loadBatchCases(supabase, input.userId, caseIds)
    : new Map();
  const walletEvidence = new Map<
    string,
    Awaited<ReturnType<typeof getWalletEvidence>>
  >();
  for (let index = 0; index < items.length; index += 8) {
    const slice = items.slice(index, index + 8);
    await Promise.all(
      slice.map(async (item) => {
        if (!item.transaction_id) return;
        walletEvidence.set(
          item.transaction_id,
          await getWalletEvidence(supabase, {
            userId: input.userId,
            transactionId: item.transaction_id,
          }),
        );
      }),
    );
  }
  for (const item of items) {
    if (!item.transaction_id || item.status !== "queued") continue;
    const evidence = walletEvidence.get(item.transaction_id);
    if (!evidence?.hasTrustedMatch) continue;
    const observation = evidence.observations.find(
      (entry) => entry.relation === "trusted_match",
    );
    if (!observation) continue;
    const finding = proactiveBatchTriageFindingSchema.parse({
      assessment: "likely_explained",
      confidence: "high",
      evidence: [
        {
          source: "wallet",
          signal: "reassuring",
          strength: "strong",
          fact: "A Wallet payment observation matches this transaction.",
          rationale:
            "The amount, currency, merchant, and authorization time match uniquely.",
          sourceReference: observation.eventId,
        },
      ],
      missingEvidence: [],
      summary: "A matching Wallet payment was observed on the user's device.",
    });
    const { data: updated, error } = await supabase
      .from("proactive_investigation_batch_items")
      .update({ status: "triaged", finding: toJson(finding) })
      .eq("batch_id", batch.id)
      .eq("transaction_id", item.transaction_id)
      .eq("status", "queued")
      .select("transaction_id")
      .maybeSingle();
    if (error) throw error;
    if (updated) {
      item.status = "triaged";
      item.finding = toJson(finding);
    }
  }
  return proactiveBatchContextSchema.parse({
    batchId: batch.id,
    items: (items ?? []).map((item) => {
      if (!item.transaction_id || !item.transaction_snapshot)
        throw new ProactiveBatchError(
          "database",
          "A batch item has no transaction snapshot",
        );
      const investigation = item.investigation_id
        ? cases.get(item.investigation_id)
        : null;
      return {
        transactionId: item.transaction_id,
        changeType: item.change_type,
        status: item.status,
        transaction: item.transaction_snapshot,
        walletEvidence: walletEvidence.get(item.transaction_id) ?? null,
        investigationId: item.investigation_id,
        finding: investigation?.result ?? item.finding ?? null,
      };
    }),
  });
}

export async function recordProactiveBatchTriage(input: {
  triage: RecordBatchTriageInput;
  sessionId: string;
  userId: string;
  supabase?: Supabase;
}) {
  const triage = recordBatchTriageInputSchema.parse(input.triage);
  const supabase = input.supabase ?? createSupabaseServiceClient();
  await loadAuthorizedRunningBatch({ ...input, batchId: triage.batchId });
  const { data, error } = await supabase
    .from("proactive_investigation_batch_items")
    .update({ finding: toJson(triage.finding), status: "triaged" })
    .eq("batch_id", triage.batchId)
    .eq("transaction_id", triage.transactionId)
    .eq("status", "queued")
    .is("investigation_id", null)
    .select("batch_id")
    .maybeSingle();
  if (error) throw error;
  if (!data)
    throw new ProactiveBatchError(
      "conflict",
      "This batch item was already investigated or triaged",
    );
  return { recorded: true as const };
}

export async function completeProactiveBatch(input: {
  completion: CompleteProactiveBatchInput;
  sessionId: string;
  userId: string;
  supabase?: Supabase;
}) {
  const completion = completeProactiveBatchInputSchema.parse(input.completion);
  const supabase = input.supabase ?? createSupabaseServiceClient();
  await loadAuthorizedRunningBatch({ ...input, batchId: completion.batchId });
  const {
    data: items,
    count,
    error: itemsError,
  } = await supabase
    .from("proactive_investigation_batch_items")
    .select("transaction_id, status, investigation_id", { count: "exact" })
    .eq("batch_id", completion.batchId);
  if (itemsError) throw itemsError;
  if (count !== items.length || count > MAX_PROACTIVE_BATCH_ITEMS)
    throw new ProactiveBatchError(
      "conflict",
      "The proactive batch is too large to complete safely",
    );
  if (
    !items?.length ||
    items.some(
      (item) => !["triaged", "completed", "legacy"].includes(item.status),
    )
  )
    throw new ProactiveBatchError(
      "conflict",
      "Every batch transaction needs a persisted finding before completion",
    );

  const decision = proactiveBatchDecisionSchema.parse(completion.decision);
  if (decision.kind === "notify") {
    const allowedIds = new Set(
      items
        .filter((item) => item.status === "completed" && item.investigation_id)
        .map((item) => item.investigation_id as string),
    );
    if (decision.investigationIds.some((id) => !allowedIds.has(id)))
      throw new ProactiveBatchError(
        "conflict",
        "Notifications can reference only completed cases in this batch",
      );
    const cases = await loadBatchCases(
      supabase,
      input.userId,
      decision.investigationIds,
    );
    for (const id of decision.investigationIds) {
      const transactionId = cases.get(id)?.transactionId;
      if (!transactionId) continue;
      const wallet = await getWalletEvidence(supabase, {
        userId: input.userId,
        transactionId,
      });
      if (wallet?.hasTrustedMatch)
        throw new ProactiveBatchError(
          "conflict",
          "Wallet evidence changed. Reload the batch and exclude matched cases from the notification.",
        );
    }
    if (
      decision.investigationIds.some((id) => {
        const result = cases.get(id)?.result;
        return !result || !shouldNotifyProactiveAssessment(result.assessment);
      })
    )
      throw new ProactiveBatchError(
        "conflict",
        "Notifications must be supported by a concerning or unresolved case",
      );
  }

  const { data, error } = await supabase
    .from("proactive_investigation_batches")
    .update({
      notification_decision: toJson(decision),
      result_message: decision.kind === "notify" ? decision.message : null,
      status: decision.kind === "notify" ? "awaiting_delivery" : "completed",
      delivery_status: decision.kind === "notify" ? "pending" : "suppressed",
      completed_at:
        decision.kind === "suppress" ? new Date().toISOString() : null,
    })
    .eq("id", completion.batchId)
    .eq("user_id", input.userId)
    .eq("status", "running")
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data)
    throw new ProactiveBatchError("conflict", "Batch is no longer running");
  return { batchId: completion.batchId, decision };
}

export async function getProactiveInvestigationStatus(input: {
  userId: string;
  supabase?: Supabase;
}) {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const { data: batches, error } = await supabase
    .from("proactive_investigation_batches")
    .select("id, created_at, status, delivery_status")
    .eq("user_id", input.userId)
    .in("status", [
      "staging",
      "queued",
      "running",
      "failed",
      "awaiting_delivery",
    ])
    .order("created_at", { ascending: false })
    .limit(5);
  if (error) throw error;
  if (!batches?.length) return { batches: [] };
  const itemGroups = await Promise.all(
    batches.map(async (batch) => {
      const { data, error: itemsError } = await supabase
        .from("proactive_investigation_batch_items")
        .select(
          "batch_id, transaction_id, transaction_snapshot, status, investigation_id, finding",
        )
        .eq("batch_id", batch.id);
      if (itemsError) throw itemsError;
      return [batch.id, data ?? []] as const;
    }),
  );
  const itemsByBatch = new Map(itemGroups);
  const visibleItems = itemGroups.flatMap(([, group]) => group.slice(0, 10));
  const caseIds = visibleItems
    .map((item) => item.investigation_id)
    .filter((id): id is string => id !== null);
  const cases = caseIds.length
    ? await loadBatchCases(supabase, input.userId, caseIds)
    : new Map();
  return getProactiveBatchStatusOutputSchema.parse({
    batches: batches.map((batch) => {
      const members = itemsByBatch.get(batch.id) ?? [];
      return {
        batchId: batch.id,
        createdAt: batch.created_at,
        status: batch.status,
        deliveryStatus: batch.delivery_status,
        totalItems: members.length,
        completedItems: members.filter((item) =>
          ["triaged", "completed", "legacy"].includes(item.status),
        ).length,
        findings: members.slice(0, 10).flatMap((item) => {
          if (!item.transaction_id || !item.transaction_snapshot) return [];
          const transaction = item.transaction_snapshot as Record<
            string,
            unknown
          >;
          const investigation = item.investigation_id
            ? cases.get(item.investigation_id)
            : null;
          const finding = investigation?.result ?? item.finding;
          const result = finding
            ? (proactiveBatchTriageFindingSchema.safeParse(finding).data ??
              investigationResultSchema.safeParse(finding).data)
            : null;
          return [
            {
              transactionId: item.transaction_id,
              merchant:
                typeof transaction.merchant === "string"
                  ? transaction.merchant
                  : null,
              name: String(transaction.name ?? "Transaction"),
              amount: Number(transaction.amount ?? 0),
              currency:
                typeof transaction.currency === "string"
                  ? transaction.currency
                  : null,
              status: item.status,
              assessment: result?.assessment ?? null,
              summary: result?.summary ?? null,
            },
          ];
        }),
      };
    }),
  });
}

export async function drainProactiveInvestigations(
  input: { limit?: number; supabase?: Supabase } = {},
) {
  if (!parseServerEnv(process.env).PROACTIVE_INVESTIGATIONS_ENABLED) return [];
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("proactive_investigation_batches")
    .select("id")
    .lte("available_at", now)
    .lt("attempts", MAX_ATTEMPTS)
    .or(
      `status.in.(queued,failed,awaiting_delivery),and(status.eq.running,lease_expires_at.lt.${now})`,
    )
    .order("created_at", { ascending: true })
    .limit(
      Math.min(
        Math.max(input.limit ?? MAX_PARALLEL_BATCHES, 1),
        MAX_PARALLEL_BATCHES,
      ),
    );
  if (error) throw error;
  return Promise.all(
    (data ?? []).map(async (row) => {
      try {
        return await processProactiveInvestigationBatch(row.id, { supabase });
      } catch {
        return { batchId: row.id, status: "failed" as const };
      }
    }),
  );
}

export async function retryUserProactiveBatch(input: {
  batchId: string;
  userId: string;
  supabase?: Supabase;
}) {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("proactive_investigation_batches")
    .update({
      status: "queued",
      attempts: 0,
      available_at: new Date().toISOString(),
      failure_code: null,
      eve_session_state: null,
      lease_token: null,
      lease_expires_at: null,
    })
    .eq("id", input.batchId)
    .eq("user_id", input.userId)
    .eq("status", "failed")
    .is("notification_decision", null)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  await audit(
    supabase,
    input.userId,
    "proactive.batch.retry_requested",
    data.id,
    { operation: "retry" },
  );
  return { batchId: data.id, status: "queued" as const };
}

export async function processProactiveInvestigationBatch(
  batchId: string,
  dependencies: {
    respond?: typeof respondToFreshAgentSession;
    send?: typeof sendInvestigationBatchAlert;
    supabase?: Supabase;
  } = {},
) {
  const supabase = dependencies.supabase ?? createSupabaseServiceClient();
  const leaseToken = randomUUID();
  const { data, error } = await supabase.rpc(
    "claim_proactive_investigation_batch",
    {
      p_batch_id: batchId,
      p_lease_expires_at: new Date(
        Date.now() + LEASE_SECONDS * 1000,
      ).toISOString(),
      p_lease_token: leaseToken,
    },
  );
  if (error) throw error;
  const batch = data[0];
  if (!batch) return { batchId, status: "not_claimed" as const };
  try {
    await audit(supabase, batch.user_id, "proactive.batch.started", batch.id, {
      attempt: batch.attempts,
      operation: "start",
    });
    const decision = batch.notification_decision
      ? proactiveBatchDecisionSchema.parse(batch.notification_decision)
      : null;
    if (!decision) {
      const response = await (
        dependencies.respond ?? respondToFreshAgentSession
      )({
        eveSessionState:
          (batch.eve_session_state as EveSessionState | null) ?? undefined,
        messageText: buildProactiveBatchAgentRequest(batch),
        userId: batch.user_id,
        onSessionState: async (state) => {
          await persistBatchSessionState(supabase, batch, leaseToken, state);
        },
      });
      await persistBatchSessionState(
        supabase,
        batch,
        leaseToken,
        response.eveSessionState,
      );
      const { data: refreshed, error: refreshedError } = await supabase
        .from("proactive_investigation_batches")
        .select("notification_decision")
        .eq("id", batch.id)
        .eq("lease_token", leaseToken)
        .single();
      if (refreshedError) throw refreshedError;
      if (!refreshed.notification_decision)
        throw new Error("Eve did not persist a batch completion decision");
      return await deliverProactiveBatch({
        batch: {
          ...batch,
          notification_decision: refreshed.notification_decision,
        },
        decision: proactiveBatchDecisionSchema.parse(
          refreshed.notification_decision,
        ),
        leaseToken,
        send: dependencies.send ?? sendInvestigationBatchAlert,
        supabase,
      });
    }
    return await deliverProactiveBatch({
      batch,
      decision,
      leaseToken,
      send: dependencies.send ?? sendInvestigationBatchAlert,
      supabase,
    });
  } catch (error) {
    const failureCode = classifyFailure(error);
    const retryAt = new Date(
      Date.now() + 30_000 * Math.max(batch.attempts, 1),
    ).toISOString();
    await supabase
      .from("proactive_investigation_batches")
      .update({
        available_at: retryAt,
        failure_code: failureCode,
        lease_expires_at: null,
        lease_token: null,
        status: batch.notification_decision ? "awaiting_delivery" : "failed",
      })
      .eq("id", batch.id)
      .eq("lease_token", leaseToken);
    await audit(supabase, batch.user_id, "proactive.batch.failed", batch.id, {
      attempt: batch.attempts,
      failure: failureCode,
      operation: "process",
      retryable: batch.attempts < MAX_ATTEMPTS,
    }).catch(() => undefined);
    throw error;
  }
}

export function buildProactiveBatchAgentRequest(
  batch: Pick<Batch, "id" | "user_id">,
) {
  return [
    "A Plaid incremental sync completed. This is a trusted proactive event for the authenticated user.",
    `Examine the full transaction batch by calling get_proactive_batch with batchId ${batch.id}.`,
    "Use one coordinated investigation workflow: first compare the whole batch and relevant shared user context, then adaptively investigate only transactions where evidence could change the assessment. Each deep investigation must call start_investigation with this batchId and exact transactionId, then complete_investigation. Persist a concise per-transaction triage finding for every item that does not need a detailed case using record_batch_triage. After all items have persisted findings, call complete_proactive_batch exactly once with either one consolidated notification decision or a suppression decision.",
    "Reason adaptively. Use prior transactions and remembered context where helpful, and choose Gmail, Calendar, public research, or additional transaction history only when they answer a concrete hypothesis. Native Eve subagents are available through the agent tool; delegate independent research only when it improves the result, never by default. Keep all writes and final notification decisions in this coordinator session.",
    "Do not treat missing receipts or unfamiliar names alone as fraud. Separate authorization timing from posting time, calibrate uncertainty, and never expose private data to public search. Do not ask permission to investigate and do not take external financial action.",
    "A transaction with baselineTiming same_day_uncertain may predate the user's bank connection: a date alone cannot establish that it was new. Do not alert solely because its timing or merchant is unfamiliar; investigate or suppress according to the actual evidence.",
    `The canonical Sentinel user ID is ${batch.user_id}.`,
  ].join(" ");
}

export function isPrivateTelegramRecipient(link: {
  telegram_chat_id: number | null;
  telegram_user_id: number | null;
}) {
  return (
    link.telegram_chat_id != null &&
    (link.telegram_user_id == null ||
      link.telegram_chat_id === link.telegram_user_id)
  );
}

export async function resolvePrivateTelegramChat(
  supabase: Supabase,
  userId: string,
) {
  const { data, error } = await supabase
    .from("telegram_links")
    .select("telegram_chat_id, telegram_user_id")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .not("linked_at", "is", null)
    .not("telegram_chat_id", "is", null)
    .order("linked_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data || !isPrivateTelegramRecipient(data)) return null;
  return data.telegram_chat_id;
}

async function loadAuthorizedRunningBatch(input: {
  batchId: string;
  sessionId: string;
  userId: string;
  supabase?: Supabase;
}) {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("proactive_investigation_batches")
    .select("id, eve_session_state, status")
    .eq("id", input.batchId)
    .eq("user_id", input.userId)
    .eq("status", "running")
    .maybeSingle();
  if (error) throw error;
  if (!data || sessionIdFromState(data.eve_session_state) !== input.sessionId)
    throw new ProactiveBatchError("not_found", "Investigation batch not found");
  return data;
}

function sessionIdFromState(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const sessionId = Reflect.get(value, "sessionId");
  return typeof sessionId === "string" ? sessionId : null;
}

async function loadBatchCases(
  supabase: Supabase,
  userId: string,
  investigationIds: string[],
) {
  const cases = new Map<
    string,
    {
      transactionId: string | null;
      status: Tables<"investigations">["status"];
      assessment: Tables<"investigations">["assessment"];
      result: ReturnType<typeof investigationResultSchema.parse> | null;
      metadata: Tables<"investigations">["metadata"];
    }
  >();
  for (const ids of chunks([...new Set(investigationIds)])) {
    const { data, error } = await supabase
      .from("investigations")
      .select("id, transaction_id, status, assessment, result, metadata")
      .eq("user_id", userId)
      .in("id", ids);
    if (error) throw error;
    for (const row of data)
      cases.set(row.id, {
        transactionId: row.transaction_id,
        status: row.status,
        assessment: row.assessment,
        result: row.result ? investigationResultSchema.parse(row.result) : null,
        metadata: row.metadata,
      });
  }
  return cases;
}

async function persistBatchSessionState(
  supabase: Supabase,
  batch: Pick<Batch, "id" | "user_id">,
  leaseToken: string,
  state: EveSessionState,
) {
  const { data, error } = await supabase
    .from("proactive_investigation_batches")
    .update({ eve_session_state: toJson(state) })
    .eq("id", batch.id)
    .eq("user_id", batch.user_id)
    .eq("lease_token", leaseToken)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data)
    throw new Error("Lost proactive batch lease while saving Eve session");
}

async function deliverProactiveBatch(input: {
  batch: Pick<Batch, "id" | "user_id"> & {
    notification_decision?: Json | null;
  };
  decision: ProactiveBatchDecision;
  leaseToken: string;
  send: typeof sendInvestigationBatchAlert;
  supabase: Supabase;
}) {
  if (input.decision.kind === "suppress") {
    await completeBatchDelivery(
      input.supabase,
      input.batch.id,
      input.leaseToken,
      "suppressed",
    );
    await audit(
      input.supabase,
      input.batch.user_id,
      "proactive.batch.completed",
      input.batch.id,
      {
        decision: "suppress",
        delivered: false,
        operation: "deliver",
      },
    );
    return { batchId: input.batch.id, status: "completed" as const };
  }
  const chatId = await resolvePrivateTelegramChat(
    input.supabase,
    input.batch.user_id,
  );
  if (chatId == null) throw new ProactiveBatchFailure("telegram_not_linked");
  const cases = await loadBatchDeliveryCases(
    input.supabase,
    input.batch.user_id,
    input.decision.investigationIds,
  );
  const eligibleCases = [];
  for (const investigation of cases) {
    const wallet = await getWalletEvidence(input.supabase, {
      userId: input.batch.user_id,
      transactionId: investigation.transactionId,
    });
    if (!wallet?.hasTrustedMatch) eligibleCases.push(investigation);
  }
  if (eligibleCases.length === 0) {
    const { error } = await input.supabase
      .from("proactive_investigation_batches")
      .update({
        notification_decision: toJson({
          kind: "suppress",
          rationale: "Wallet observations matched the cases before delivery.",
        }),
        result_message: null,
      })
      .eq("id", input.batch.id)
      .eq("lease_token", input.leaseToken);
    if (error) throw error;
    await completeBatchDelivery(
      input.supabase,
      input.batch.id,
      input.leaseToken,
      "suppressed",
    );
    return { batchId: input.batch.id, status: "completed" as const };
  }
  const message =
    eligibleCases.length === cases.length
      ? input.decision.message
      : `I found ${eligibleCases.length === 1 ? "a transaction" : "some transactions"} to check:\n\n${eligibleCases.map((item) => `${item.transaction.merchant ?? item.transaction.name}: ${item.transaction.amount.toFixed(2)} ${item.transaction.currency ?? ""}`).join("\n")}\n\nAsk me about ${eligibleCases.length === 1 ? "it" : "any of them"} and I can explain what I found.`.slice(
          0,
          3500,
        );
  if (eligibleCases.length !== cases.length) {
    const { error } = await input.supabase
      .from("proactive_investigation_batches")
      .update({
        notification_decision: toJson({
          ...input.decision,
          message,
          investigationIds: eligibleCases.map((item) => item.investigationId),
        }),
        result_message: message,
      })
      .eq("id", input.batch.id)
      .eq("lease_token", input.leaseToken);
    if (error) throw error;
  }
  const sent = await input.send({
    chatId,
    batchId: input.batch.id,
    deliveryId: input.batch.id,
    deliveryKind: "proactive_batch",
    message,
    cases: eligibleCases,
    userId: input.batch.user_id,
  });
  if (!sent) throw new ProactiveBatchFailure("telegram_unavailable");
  await completeBatchDelivery(
    input.supabase,
    input.batch.id,
    input.leaseToken,
    "delivered",
  );
  await audit(
    input.supabase,
    input.batch.user_id,
    "proactive.batch.completed",
    input.batch.id,
    {
      caseCount: eligibleCases.length,
      delivered: true,
      operation: "deliver",
    },
  );
  return { batchId: input.batch.id, status: "completed" as const };
}

async function loadBatchDeliveryCases(
  supabase: Supabase,
  userId: string,
  investigationIds: string[],
): Promise<InvestigationBatchAlertCase[]> {
  const result: InvestigationBatchAlertCase[] = [];
  for (const ids of chunks(investigationIds)) {
    const { data: rows, error } = await supabase
      .from("investigations")
      .select("id, transaction_id, status, result, metadata")
      .eq("user_id", userId)
      .in("id", ids);
    if (error) throw error;
    for (const row of rows ?? []) {
      if (row.status !== "completed" && row.status !== "needs_user") continue;
      const metadata =
        row.metadata && typeof row.metadata === "object"
          ? (row.metadata as Record<string, unknown>)
          : {};
      const caseState =
        metadata.case && typeof metadata.case === "object"
          ? (metadata.case as Record<string, unknown>)
          : {};
      const snapshot = caseState.transactionSnapshot;
      if (!row.transaction_id || !snapshot || !row.result) continue;
      result.push({
        investigationId: row.id,
        transactionId: row.transaction_id,
        transaction: snapshot as InvestigationBatchAlertCase["transaction"],
        result: investigationResultSchema.parse(row.result),
      });
    }
  }
  if (result.length !== investigationIds.length)
    throw new ProactiveBatchFailure("investigation_missing");
  return result;
}

async function completeBatchDelivery(
  supabase: Supabase,
  batchId: string,
  leaseToken: string,
  deliveryStatus: "delivered" | "suppressed",
) {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("proactive_investigation_batches")
    .update({
      status: "completed",
      completed_at: now,
      delivered_at: deliveryStatus === "delivered" ? now : null,
      delivery_status: deliveryStatus,
      lease_expires_at: null,
      lease_token: null,
    })
    .eq("id", batchId)
    .eq("lease_token", leaseToken)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Lost proactive batch lease during delivery");
}

class ProactiveBatchFailure extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function classifyFailure(error: unknown) {
  if (error instanceof ProactiveBatchFailure) return error.code;
  if (error instanceof ProactiveBatchError) return error.kind;
  if (error instanceof Error && /Eve/i.test(error.message))
    return "agent_unavailable";
  return "processing_failed";
}

async function audit(
  supabase: Supabase,
  userId: string,
  action: string,
  entityId: string,
  metadata: Record<string, unknown>,
) {
  await writeAuditLog(supabase, {
    action,
    entity_id: entityId,
    entity_type: "proactive_investigation_batch",
    metadata: toJson(metadata),
    user_id: userId,
  });
}
