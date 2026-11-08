import { randomUUID } from "node:crypto";
import { parseServerEnv } from "@sentinel/config";
import type { Tables } from "@sentinel/db";
import { investigationResultSchema } from "@sentinel/schemas";
import { respondToFreshAgentSession } from "../lib/agent-response";
import { sendInvestigationAlert } from "../lib/native-telegram";
import { createSupabaseServiceClient } from "../lib/supabase";
import { toJson, writeAuditLog } from "./plaid-items";

const LEASE_SECONDS = 900;
const MAX_ATTEMPTS = 3;
type Supabase = ReturnType<typeof createSupabaseServiceClient>;
type Job = Tables<"proactive_investigation_jobs">;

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

export async function enqueueProactiveInvestigations(input: {
  plaidItemId: string;
  transactionIds: string[];
  userId: string;
  supabase?: Supabase;
}) {
  if (!parseServerEnv(process.env).PROACTIVE_INVESTIGATIONS_ENABLED) return 0;
  if (input.transactionIds.length === 0) return 0;
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("transactions")
    .select("id, amount, metadata, plaid_transaction_id, removed_at")
    .eq("user_id", input.userId)
    .eq("plaid_item_id", input.plaidItemId)
    .in("plaid_transaction_id", input.transactionIds);
  if (error) throw error;
  const eligible = data.filter(isProactiveEligible);
  if (eligible.length === 0) return 0;
  const { data: inserted, error: insertError } = await supabase
    .from("proactive_investigation_jobs")
    .upsert(
      eligible.map((transaction) => ({
        dedupe_key: proactiveDedupeKey(transaction),
        plaid_item_id: input.plaidItemId,
        transaction_id: transaction.id,
        user_id: input.userId,
      })),
      { onConflict: "dedupe_key" },
    )
    .select("id, status");
  if (insertError) throw insertError;
  const actionable = inserted.filter((job) => job.status !== "completed");
  for (const job of actionable) {
    await audit(
      supabase,
      input.userId,
      "proactive.investigation.enqueued",
      job.id,
      {
        operation: "enqueue",
      },
    );
  }
  return actionable.length;
}

export async function drainProactiveInvestigations(
  input: { limit?: number; supabase?: Supabase } = {},
) {
  if (!parseServerEnv(process.env).PROACTIVE_INVESTIGATIONS_ENABLED) return [];
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const { data, error } = await supabase
    .from("proactive_investigation_jobs")
    .select("id")
    .in("status", ["queued", "failed", "running"])
    .lte("available_at", new Date().toISOString())
    .lt("attempts", MAX_ATTEMPTS)
    .order("created_at", { ascending: true })
    .limit(Math.min(Math.max(input.limit ?? 1, 1), 3));
  if (error) throw error;
  const results = [];
  for (const row of data) {
    try {
      results.push(await processProactiveInvestigation(row.id, { supabase }));
    } catch {
      results.push({ jobId: row.id, status: "failed" as const });
    }
  }
  return results;
}

export async function processProactiveInvestigation(
  jobId: string,
  dependencies: {
    respond?: typeof respondToFreshAgentSession;
    send?: typeof sendInvestigationAlert;
    supabase?: Supabase;
  } = {},
) {
  const supabase = dependencies.supabase ?? createSupabaseServiceClient();
  const leaseToken = randomUUID();
  const { data, error } = await supabase.rpc(
    "claim_proactive_investigation_job",
    {
      p_job_id: jobId,
      p_lease_expires_at: new Date(
        Date.now() + LEASE_SECONDS * 1000,
      ).toISOString(),
      p_lease_token: leaseToken,
    },
  );
  if (error) throw error;
  const job = data[0];
  if (!job) return { jobId, status: "not_claimed" as const };
  await audit(
    supabase,
    job.user_id,
    "proactive.investigation.started",
    job.id,
    {
      attempt: job.attempts,
      operation: "start",
    },
  );
  try {
    const reply =
      job.result_message ??
      (
        await (dependencies.respond ?? respondToFreshAgentSession)(
          buildProactiveAgentRequest(job),
        )
      ).reply;
    const investigation = await resolveInvestigation(supabase, job);
    await persistResult(supabase, job, leaseToken, reply, investigation.id);
    if (!shouldNotifyProactiveAssessment(investigation.assessment)) {
      await completeJob(supabase, job, leaseToken, "suppressed");
      await audit(
        supabase,
        job.user_id,
        "proactive.investigation.completed",
        job.id,
        {
          assessment: investigation.assessment,
          delivered: false,
          operation: "complete",
        },
      );
      return { jobId, status: "completed" as const };
    }
    const chatId = await resolvePrivateTelegramChat(supabase, job.user_id);
    if (chatId == null) throw new ProactiveFailure("telegram_not_linked");
    const result = investigationResultSchema.parse(investigation.result);
    const sent = await (dependencies.send ?? sendInvestigationAlert)({
      chatId,
      investigationId: investigation.id,
      deliveryId: job.id,
      deliveryKind: "proactive",
      transactionId: job.transaction_id,
      message: reply,
      result,
      userId: job.user_id,
    });
    if (!sent) throw new ProactiveFailure("telegram_unavailable");
    await completeJob(supabase, job, leaseToken, "delivered");
    await audit(
      supabase,
      job.user_id,
      "proactive.investigation.completed",
      job.id,
      {
        assessment: investigation.assessment,
        delivered: true,
        operation: "complete",
      },
    );
    return { jobId, status: "completed" as const };
  } catch (error) {
    const failureCode = classifyFailure(error);
    const retryAt = new Date(
      Date.now() + 30_000 * Math.max(job.attempts, 1),
    ).toISOString();
    await supabase
      .from("proactive_investigation_jobs")
      .update({
        available_at: retryAt,
        failure_code: failureCode,
        lease_expires_at: null,
        lease_token: null,
        status: "failed",
      })
      .eq("id", job.id)
      .eq("lease_token", leaseToken);
    await audit(
      supabase,
      job.user_id,
      "proactive.investigation.failed",
      job.id,
      {
        attempt: job.attempts,
        failure: failureCode,
        operation: "process",
        retryable: job.attempts < MAX_ATTEMPTS,
      },
    ).catch(() => undefined);
    throw error;
  }
}

export function buildProactiveAgentRequest(
  job: Pick<Job, "transaction_id" | "user_id">,
) {
  return {
    messageText: [
      "This is a trusted server-originated proactive transaction investigation triggered by a new financial event.",
      `The already-resolved internal transaction UUID is ${job.transaction_id}. Call start_investigation directly with this exact transactionId; do not call query_transactions to resolve it first. The start tool verifies ownership and returns the authoritative transaction.`,
      "Use the transaction-investigation skill, call start_investigation and complete_investigation, then return one concise plain-text message for the user.",
      "Do not ask for permission merely to investigate. Do not take any external financial action.",
    ].join(" "),
    userId: job.user_id,
  };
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

async function resolveInvestigation(supabase: Supabase, job: Job) {
  if (job.investigation_id) {
    const { data, error } = await supabase
      .from("investigations")
      .select("id, assessment, result")
      .eq("id", job.investigation_id)
      .eq("user_id", job.user_id)
      .maybeSingle();
    if (error || !data?.assessment)
      throw new ProactiveFailure("investigation_missing");
    return data;
  }
  const { data, error } = await supabase
    .from("investigations")
    .select("id, assessment, result")
    .eq("user_id", job.user_id)
    .eq("transaction_id", job.transaction_id)
    .gte("created_at", job.started_at ?? job.created_at)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data?.assessment)
    throw new ProactiveFailure("investigation_missing");
  await supabase
    .from("investigations")
    .update({ trigger_type: "webhook" })
    .eq("id", data.id)
    .eq("user_id", job.user_id);
  return data;
}

async function completeJob(
  supabase: Supabase,
  job: Job,
  leaseToken: string,
  deliveryStatus: "delivered" | "suppressed",
) {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("proactive_investigation_jobs")
    .update({
      completed_at: now,
      delivered_at: deliveryStatus === "delivered" ? now : null,
      delivery_status: deliveryStatus,
      lease_expires_at: null,
      lease_token: null,
      status: "completed",
    })
    .eq("id", job.id)
    .eq("lease_token", leaseToken)
    .select("id")
    .maybeSingle();
  if (error || !data) throw error ?? new Error("Lost proactive job lease");
}

async function persistResult(
  supabase: Supabase,
  job: Job,
  leaseToken: string,
  reply: string,
  investigationId: string,
) {
  const { error } = await supabase
    .from("proactive_investigation_jobs")
    .update({ investigation_id: investigationId, result_message: reply })
    .eq("id", job.id)
    .eq("lease_token", leaseToken);
  if (error) throw error;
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

class ProactiveFailure extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function classifyFailure(error: unknown) {
  if (error instanceof ProactiveFailure) return error.code;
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
    entity_type: "proactive_investigation_job",
    metadata: toJson(metadata),
    user_id: userId,
  });
}
