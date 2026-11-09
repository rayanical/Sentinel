import { parseServerEnv } from "@sentinel/config";
import { signAgentToken } from "@sentinel/core";
import { Client } from "eve/client";
import { SessionNotActiveError } from "eve/sessions";
import { createSupabaseServiceClient } from "../lib/supabase";
import { isDemoWalletSecretValid } from "./wallet-telemetry";

export type DemoResetResult = {
  deleted: {
    transactions: number;
    walletObservations: number;
    investigations: number;
    proactiveBatches: number;
  };
};

export class DemoResetError extends Error {
  constructor(
    public readonly kind:
      | "unavailable"
      | "unauthorized"
      | "busy"
      | "mixed_batch",
  ) {
    super(kind);
  }
}

export function planDemoBatchDeletion(
  items: Array<{ batch_id: string; transaction_id: string | null }>,
  demoTransactionIds: Set<string>,
) {
  const transactionsByBatch = new Map<string, Set<string>>();
  const unsafeBatchIds = new Set<string>();
  for (const item of items) {
    if (!item.transaction_id || !demoTransactionIds.has(item.transaction_id)) {
      unsafeBatchIds.add(item.batch_id);
      continue;
    }
    const transactionIds =
      transactionsByBatch.get(item.batch_id) ?? new Set<string>();
    transactionIds.add(item.transaction_id);
    transactionsByBatch.set(item.batch_id, transactionIds);
  }
  const batchIds = [...transactionsByBatch.keys()];
  const mixedBatchIds = batchIds.filter((batchId) =>
    unsafeBatchIds.has(batchId),
  );
  return { batchIds, mixedBatchIds };
}

export async function endRecordedTelegramSession(
  metadata: unknown,
  end: (sessionId: string) => Promise<boolean>,
) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata))
    return false;
  const native = Reflect.get(metadata, "nativeTelegramSession");
  if (native === undefined) return false;
  if (
    !native ||
    typeof native !== "object" ||
    Array.isArray(native) ||
    Reflect.get(native, "version") !== 1 ||
    typeof Reflect.get(native, "sessionId") !== "string" ||
    !Reflect.get(native, "sessionId")
  )
    throw new Error("Cannot safely reset an unknown Telegram session");
  const sessionId: string = Reflect.get(native, "sessionId");
  try {
    if (!(await end(sessionId)))
      throw new Error("Could not end the Telegram session");
  } catch (error) {
    if (!SessionNotActiveError.is(error) || error.retryable) throw error;
  }
  return true;
}

export async function resetDemoSimulator(input: {
  installationId: string;
  secret: string;
}): Promise<DemoResetResult> {
  const env = parseServerEnv(process.env);
  if (
    !env.DEMO_TRANSACTIONS_ENABLED ||
    !env.PROACTIVE_INVESTIGATIONS_ENABLED ||
    env.PLAID_ENV !== "sandbox"
  )
    throw new DemoResetError("unavailable");

  const supabase = createSupabaseServiceClient();
  const { data: installation, error: installationError } = await supabase
    .from("wallet_installations")
    .select("user_id, demo_secret_hash, enabled")
    .eq("id", input.installationId)
    .maybeSingle();
  if (installationError) throw installationError;
  if (
    !installation?.enabled ||
    !isDemoWalletSecretValid(input.secret, installation)
  )
    throw new DemoResetError("unauthorized");

  const userId = installation.user_id;
  const { data: contexts, error: contextError } = await supabase
    .from("demo_transaction_context")
    .select("plaid_item_id")
    .eq("user_id", userId);
  if (contextError) throw contextError;

  const { data: transactions, error: transactionError } = await supabase
    .from("transactions")
    .select("id, plaid_transaction_id, plaid_item_id")
    .eq("user_id", userId)
    .contains("metadata", { simulatedTransactionContext: true });
  if (transactionError) throw transactionError;

  if ((contexts?.length ?? 0) > (transactions?.length ?? 0))
    throw new DemoResetError("busy");

  const transactionIds = new Set((transactions ?? []).map((row) => row.id));
  const plaidTransactionIds = new Set(
    (transactions ?? []).map((row) => row.plaid_transaction_id),
  );
  const batchItems = transactionIds.size
    ? await supabase
        .from("proactive_investigation_batch_items")
        .select("batch_id, transaction_id")
        .in("transaction_id", [...transactionIds])
    : { data: [], error: null };
  if (batchItems.error) throw batchItems.error;
  const relatedBatchIds = [
    ...new Set((batchItems.data ?? []).map((item) => item.batch_id)),
  ];
  const completeBatchItems = relatedBatchIds.length
    ? await supabase
        .from("proactive_investigation_batch_items")
        .select("batch_id, transaction_id")
        .in("batch_id", relatedBatchIds)
    : { data: [], error: null };
  if (completeBatchItems.error) throw completeBatchItems.error;
  const batchPlan = planDemoBatchDeletion(
    completeBatchItems.data ?? [],
    transactionIds,
  );
  if (batchPlan.mixedBatchIds.length > 0)
    throw new DemoResetError("mixed_batch");

  if (batchPlan.batchIds.length > 0) {
    const { data: batches, error } = await supabase
      .from("proactive_investigation_batches")
      .select("id, status")
      .in("id", batchPlan.batchIds);
    if (error) throw error;
    if (
      batches.some(
        (batch) =>
          batch.status === "running" || batch.status === "awaiting_delivery",
      )
    )
      throw new DemoResetError("busy");
  }

  const { data: cases, error: casesError } = transactionIds.size
    ? await supabase
        .from("investigations")
        .select("id")
        .eq("user_id", userId)
        .in("transaction_id", [...transactionIds])
    : { data: [], error: null };
  if (casesError) throw casesError;

  const { data: walletEvents, error: walletError } = await supabase
    .from("wallet_events")
    .select("id")
    .eq("user_id", userId)
    .eq("installation_id", input.installationId)
    .contains("metadata", { simulatorOrigin: "sites" });
  if (walletError) throw walletError;

  const { data: link, error: linkError } = await supabase
    .from("telegram_links")
    .select("telegram_chat_id")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .not("linked_at", "is", null)
    .maybeSingle();
  if (linkError) throw linkError;
  if (link?.telegram_chat_id != null) {
    const { data: thread, error: threadError } = await supabase
      .from("conversation_threads")
      .select("id, metadata")
      .eq("user_id", userId)
      .eq("channel", "telegram")
      .eq("external_id", String(link.telegram_chat_id))
      .maybeSingle();
    if (threadError) throw threadError;
    if (thread) {
      const ended = await endRecordedTelegramSession(
        thread.metadata,
        async (sessionId) => {
          if (!env.SENTINEL_AGENT_AUTH_SECRET)
            throw new Error("SENTINEL_AGENT_AUTH_SECRET is required");
          const secret = env.SENTINEL_AGENT_AUTH_SECRET;
          const client = new Client({
            baseUrl: env.EVE_AGENT_URL,
            redirect: "error",
            auth: {
              bearer: () =>
                signAgentToken(
                  { audience: "sentinel-eve", issuer: "sentinel-api", userId },
                  secret,
                ),
            },
          });
          const result = await (
            await client.sessions.attach(sessionId).end()
          ).result();
          return result.status === "completed" && result.sessionEnded;
        },
      );
      if (
        ended &&
        thread.metadata &&
        typeof thread.metadata === "object" &&
        !Array.isArray(thread.metadata)
      ) {
        const { nativeTelegramSession: _session, ...metadata } =
          thread.metadata;
        const { error } = await supabase
          .from("conversation_threads")
          .update({ metadata })
          .eq("id", thread.id)
          .eq("metadata", JSON.stringify(thread.metadata));
        if (error) throw error;
      }
    }
  }

  if (batchPlan.batchIds.length > 0) {
    const { error } = await supabase
      .from("proactive_investigation_batches")
      .delete()
      .in("id", batchPlan.batchIds);
    if (error) throw error;
  }
  if (cases.length > 0) {
    const { error } = await supabase
      .from("investigations")
      .delete()
      .eq("user_id", userId)
      .in(
        "id",
        cases.map((row) => row.id),
      );
    if (error) throw error;
  }
  if (walletEvents.length > 0) {
    const { error } = await supabase
      .from("wallet_events")
      .delete()
      .eq("user_id", userId)
      .eq("installation_id", input.installationId)
      .in(
        "id",
        walletEvents.map((event) => event.id),
      );
    if (error) throw error;
  }
  if (transactionIds.size > 0) {
    const { error } = await supabase
      .from("plaid_baseline_candidates")
      .delete()
      .eq("user_id", userId)
      .in("plaid_transaction_id", [...plaidTransactionIds]);
    if (error) throw error;
    const { error: deleteTransactionsError } = await supabase
      .from("transactions")
      .delete()
      .eq("user_id", userId)
      .in("id", [...transactionIds]);
    if (deleteTransactionsError) throw deleteTransactionsError;
  }
  const itemIds = [
    ...new Set((contexts ?? []).map((row) => row.plaid_item_id)),
  ];
  if (itemIds.length > 0) {
    const { error } = await supabase
      .from("demo_transaction_context")
      .delete()
      .eq("user_id", userId)
      .in("plaid_item_id", itemIds);
    if (error) throw error;
  }

  const deleted = {
    investigations: cases.length,
    proactiveBatches: batchPlan.batchIds.length,
    transactions: transactions?.length ?? 0,
    walletObservations: walletEvents.length,
  };
  const { error: auditError } = await supabase.from("audit_logs").insert({
    action: "demo.simulator.reset",
    entity_type: "wallet_installation",
    entity_id: input.installationId,
    metadata: deleted,
    user_id: userId,
  });
  if (auditError) throw auditError;
  return { deleted };
}
