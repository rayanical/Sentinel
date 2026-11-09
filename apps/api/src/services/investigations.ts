import { randomUUID } from "node:crypto";
import {
  type CompleteInvestigationInput,
  completeInvestigationOutputSchema,
  type FindInvestigationContextsInput,
  findInvestigationContextsInputSchema,
  findInvestigationContextsOutputSchema,
  type InvestigationActionInput,
  type InvestigationActionRecord,
  type InvestigationCaseState,
  type InvestigationContext,
  type InvestigationResult,
  type InvestigationTransaction,
  investigationActionInputSchema,
  investigationActionOutputSchema,
  investigationContextSchema,
  investigationMetadataSchema,
  investigationResultSchema,
  investigationTransactionSchema,
  startInvestigationOutputSchema,
} from "@sentinel/schemas";
import { z } from "zod";
import { chunks } from "../lib/chunks";
import type { createSupabaseServiceClient } from "../lib/supabase";
import { isPreciseAuthorizationTime } from "./plaid-baseline";
import { toJson } from "./plaid-items";
import { getWalletEvidence } from "./wallet-evidence";

type Supabase = ReturnType<typeof createSupabaseServiceClient>;

export class InvestigationError extends Error {
  constructor(
    public readonly kind: "not_found" | "conflict" | "database",
    message: string,
  ) {
    super(message);
  }
}

function safeLocation(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const source = value as Record<string, unknown>;
  const location = Object.fromEntries(
    ["city", "region", "country"]
      .map((key) => [key, source[key]])
      .filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
  );
  return Object.keys(location).length ? location : undefined;
}

function safeCategories(value: unknown) {
  if (Array.isArray(value))
    return value.filter((item): item is string => typeof item === "string");
  return typeof value === "string" && value ? [value] : [];
}

export async function startInvestigation(input: {
  sessionId: string;
  supabase: Supabase;
  transactionId: string;
  userId: string;
  followUpOf?: string;
  batchId?: string;
}) {
  if (input.batchId && input.followUpOf)
    throw new InvestigationError(
      "conflict",
      "A batch investigation cannot also reopen a prior case",
    );

  let normalizedTransaction: InvestigationTransaction;
  let batchItem:
    | {
        batchId: string;
        fingerprint: string;
        changeType: "added" | "meaningfully_modified";
        status: string;
        investigationId: string | null;
      }
    | undefined;
  if (input.batchId) {
    const { data: batch, error: batchError } = await input.supabase
      .from("proactive_investigation_batches")
      .select("id, eve_session_state, status")
      .eq("id", input.batchId)
      .eq("user_id", input.userId)
      .eq("status", "running")
      .maybeSingle();
    if (batchError)
      throw new InvestigationError("database", "Batch lookup failed");
    if (
      !batch ||
      sessionIdFromState(batch.eve_session_state) !== input.sessionId
    )
      throw new InvestigationError(
        "not_found",
        "Investigation batch not found",
      );

    const { data: member, error: memberError } = await input.supabase
      .from("proactive_investigation_batch_items")
      .select(
        "batch_id, transaction_id, transaction_snapshot, fingerprint, change_type, status, investigation_id",
      )
      .eq("batch_id", input.batchId)
      .eq("transaction_id", input.transactionId)
      .maybeSingle();
    if (memberError)
      throw new InvestigationError("database", "Batch item lookup failed");
    if (!member?.transaction_snapshot || !member.fingerprint)
      throw new InvestigationError("not_found", "Batch transaction not found");
    try {
      normalizedTransaction = investigationTransactionSchema.parse(
        member.transaction_snapshot,
      );
    } catch {
      throw new InvestigationError(
        "database",
        "Batch transaction snapshot is invalid",
      );
    }
    if (normalizedTransaction.id !== input.transactionId)
      throw new InvestigationError(
        "conflict",
        "Batch transaction snapshot does not match its member",
      );
    batchItem = {
      batchId: input.batchId,
      fingerprint: member.fingerprint,
      changeType: member.change_type as "added" | "meaningfully_modified",
      status: member.status,
      investigationId: member.investigation_id,
    };
  } else {
    normalizedTransaction = await loadTransaction(input);
  }

  if (batchItem?.investigationId) {
    const existing = await loadBatchInvestigation(
      { ...input, batchId: input.batchId as string },
      batchItem.investigationId,
    );
    if (existing)
      return {
        ...startOutputForExisting(normalizedTransaction, existing),
        walletEvidence: await getWalletEvidence(input.supabase, input),
      };
  }
  if (batchItem && batchItem.status !== "queued")
    throw new InvestigationError(
      "conflict",
      "Batch item is already being handled",
    );

  if (batchItem) {
    const wallet = await getWalletEvidence(input.supabase, input);
    if (wallet?.hasTrustedMatch)
      throw new InvestigationError(
        "conflict",
        "A trusted Wallet match arrived. Reload the batch to record its finding before continuing.",
      );
  }

  if (input.batchId) {
    const { data: previousCase, error: previousCaseError } =
      await input.supabase
        .from("investigations")
        .select(
          "id, status, result, assessment, confidence, summary, eve_session_id",
        )
        .eq("user_id", input.userId)
        .eq("transaction_id", input.transactionId)
        .contains("metadata", { batch: { id: input.batchId } })
        .maybeSingle();
    if (previousCaseError)
      throw new InvestigationError("database", "Batch case lookup failed");
    if (previousCase) {
      if (
        previousCase.status === "running" &&
        previousCase.eve_session_id !== input.sessionId
      ) {
        const { error: rebindError } = await input.supabase
          .from("investigations")
          .update({ eve_session_id: input.sessionId })
          .eq("id", previousCase.id)
          .eq("user_id", input.userId)
          .eq("status", "running");
        if (rebindError)
          throw new InvestigationError(
            "database",
            "Batch case could not be resumed",
          );
      }
      await input.supabase
        .from("proactive_investigation_batch_items")
        .update({
          investigation_id: previousCase.id,
          status: isCompletedInvestigationStatus(previousCase.status)
            ? "completed"
            : "investigating",
        })
        .eq("batch_id", input.batchId)
        .eq("transaction_id", input.transactionId);
      return {
        ...startOutputForExisting(normalizedTransaction, previousCase),
        walletEvidence: await getWalletEvidence(input.supabase, input),
      };
    }
  }
  if (input.followUpOf) {
    const { data: prior, error } = await input.supabase
      .from("investigations")
      .select("id")
      .eq("id", input.followUpOf)
      .eq("user_id", input.userId)
      .eq("transaction_id", input.transactionId)
      .maybeSingle();
    if (error)
      throw new InvestigationError(
        "database",
        "Prior investigation lookup failed",
      );
    if (!prior)
      throw new InvestigationError(
        "not_found",
        "Prior investigation not found for this transaction",
      );
  }

  let previousAssessment: {
    investigationId: string;
    assessment: InvestigationResult["assessment"];
    confidence: InvestigationResult["confidence"];
    summary: string;
  } | null = null;
  const { data: previous, error: previousError } = await input.supabase
    .from("investigations")
    .select("id, assessment, confidence, summary")
    .eq("user_id", input.userId)
    .eq("transaction_id", input.transactionId)
    .in("status", ["completed", "needs_user"])
    .not("assessment", "is", null)
    .not("confidence", "is", null)
    .not("summary", "is", null)
    .order("completed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (previousError)
    throw new InvestigationError("database", "Prior assessment lookup failed");
  if (previous?.assessment && previous.confidence && previous.summary) {
    previousAssessment = {
      investigationId: previous.id,
      assessment: previous.assessment as InvestigationResult["assessment"],
      confidence: previous.confidence as InvestigationResult["confidence"],
      summary: previous.summary,
    };
  }

  const location = normalizedTransaction.location;
  const requiresCalendar =
    normalizedTransaction.paymentChannel === "in store" &&
    normalizedTransaction.authorizedDatetime !== null &&
    Boolean(location?.city || location?.region || location?.country);
  const evidenceRequirements = { calendar: requiresCalendar };

  const { data: investigation, error: insertError } = await input.supabase
    .from("investigations")
    .insert({
      user_id: input.userId,
      transaction_id: input.transactionId,
      trigger_type: input.batchId ? "webhook" : "manual",
      status: "running",
      eve_session_id: input.sessionId,
      metadata: toJson({
        evidenceRequirements,
        ...(batchItem
          ? {
              batch: {
                id: batchItem.batchId,
                fingerprint: batchItem.fingerprint,
                changeType: batchItem.changeType,
              },
            }
          : {}),
        case: {
          transactionSnapshot: normalizedTransaction,
          actions: [],
          reminder: null,
          ...(input.followUpOf ? { reopenedFrom: input.followUpOf } : {}),
        },
      }),
    })
    .select("id")
    .single();
  if (insertError || !investigation)
    throw new InvestigationError(
      "database",
      "Investigation could not be started",
    );

  if (batchItem) {
    const { error: linkError } = await input.supabase
      .from("proactive_investigation_batch_items")
      .update({
        investigation_id: investigation.id,
        finding: null,
        status: "investigating",
      })
      .eq("batch_id", batchItem.batchId)
      .eq("transaction_id", input.transactionId);
    if (linkError)
      throw new InvestigationError(
        "database",
        "Batch case could not be linked",
      );
  }

  return startInvestigationOutputSchema.parse({
    investigationId: investigation.id,
    status: "running",
    transaction: normalizedTransaction,
    result: null,
    previousAssessment,
    evidenceRequirements,
    walletEvidence: await getWalletEvidence(input.supabase, input),
  });
}

export async function getInvestigationTransactionSnapshot(input: {
  supabase: Supabase;
  userId: string;
  transactionId: string;
  includeRemoved?: boolean;
}) {
  return loadTransaction(input);
}

export async function getInvestigationTransactionSnapshots(input: {
  supabase: Supabase;
  userId: string;
  transactionIds: string[];
  includeRemoved?: boolean;
}) {
  if (input.transactionIds.length === 0) return [];
  const snapshots: ReturnType<typeof normalizeTransactionRow>[] = [];
  for (const ids of chunks([...new Set(input.transactionIds)])) {
    let query = input.supabase
      .from("transactions")
      .select(transactionSelect)
      .eq("user_id", input.userId)
      .in("id", ids);
    if (!input.includeRemoved) query = query.is("removed_at", null);
    const { data, error } = await query;
    if (error)
      throw new InvestigationError("database", "Transaction lookup failed");
    try {
      snapshots.push(...data.map(normalizeTransactionRow));
    } catch {
      throw new InvestigationError(
        "database",
        "Transaction normalization failed",
      );
    }
  }
  return snapshots;
}

function sessionIdFromState(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const sessionId = Reflect.get(value, "sessionId");
  return typeof sessionId === "string" ? sessionId : null;
}

function isCompletedInvestigationStatus(status: string) {
  return status === "completed" || status === "needs_user";
}

async function loadBatchInvestigation(
  input: {
    batchId: string;
    supabase: Supabase;
    userId: string;
    sessionId: string;
    transactionId: string;
  },
  investigationId: string,
) {
  const { data, error } = await input.supabase
    .from("investigations")
    .select(
      "id, transaction_id, status, result, assessment, confidence, summary, eve_session_id, metadata",
    )
    .eq("id", investigationId)
    .eq("user_id", input.userId)
    .eq("transaction_id", input.transactionId)
    .maybeSingle();
  if (error)
    throw new InvestigationError("database", "Batch case lookup failed");
  if (!data) throw new InvestigationError("not_found", "Batch case not found");
  const metadata = investigationMetadataSchema.parse(data.metadata ?? {});
  if (metadata.batch?.id !== input.batchId)
    throw new InvestigationError("not_found", "Batch case not found");
  if (data.status !== "running" && !isCompletedInvestigationStatus(data.status))
    throw new InvestigationError("conflict", "Batch case is no longer active");
  if (data.status === "running" && data.eve_session_id !== input.sessionId) {
    const { error: rebindError } = await input.supabase
      .from("investigations")
      .update({ eve_session_id: input.sessionId })
      .eq("id", data.id)
      .eq("user_id", input.userId)
      .eq("status", "running");
    if (rebindError)
      throw new InvestigationError(
        "database",
        "Batch case could not be resumed",
      );
  }
  const { error: memberError } = await input.supabase
    .from("proactive_investigation_batch_items")
    .update({
      finding: null,
      status: isCompletedInvestigationStatus(data.status)
        ? "completed"
        : "investigating",
    })
    .eq("batch_id", input.batchId)
    .eq("transaction_id", input.transactionId)
    .eq("investigation_id", data.id);
  if (memberError)
    throw new InvestigationError("database", "Batch item could not be resumed");
  return data;
}

function startOutputForExisting(
  transaction: InvestigationTransaction,
  existing: {
    id: string;
    status: string;
    result?: unknown;
    assessment?: string | null;
    confidence?: string | null;
    summary?: string | null;
  },
) {
  if (
    existing.status !== "running" &&
    !isCompletedInvestigationStatus(existing.status)
  )
    throw new InvestigationError("conflict", "Batch case is no longer active");
  const result = existing.result
    ? investigationResultSchema.parse(existing.result)
    : null;
  const evidenceRequirements = {
    calendar:
      transaction.paymentChannel === "in store" &&
      transaction.authorizedDatetime !== null &&
      Boolean(
        transaction.location?.city ||
          transaction.location?.region ||
          transaction.location?.country,
      ),
  };
  return startInvestigationOutputSchema.parse({
    investigationId: existing.id,
    status: result ? "completed" : "running",
    transaction,
    result,
    previousAssessment: null,
    evidenceRequirements,
  });
}

export async function completeInvestigation(input: {
  completion: CompleteInvestigationInput;
  sessionId?: string;
  supabase: Supabase;
  userId: string;
}) {
  const { data: running, error: lookupError } = await input.supabase
    .from("investigations")
    .select("id, metadata, created_at, eve_session_id, status, result")
    .eq("id", input.completion.investigationId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (lookupError)
    throw new InvestigationError("database", "Investigation lookup failed");
  if (!running)
    throw new InvestigationError("not_found", "Investigation not found");

  if (input.sessionId && running.eve_session_id !== input.sessionId)
    throw new InvestigationError("not_found", "Investigation not found");

  const metadata = investigationMetadataSchema.parse(running.metadata ?? {});
  if (running.status !== "running") {
    if (metadata.batch && running.result) {
      const result = investigationResultSchema.parse(running.result);
      await completeBatchCaseItem({
        investigationId: running.id,
        metadata,
        sessionId: input.sessionId,
        supabase: input.supabase,
        userId: input.userId,
      });
      const status =
        result.assessment === "needs_user_confirmation"
          ? "needs_user"
          : "completed";
      return completeInvestigationOutputSchema.parse({
        investigationId: running.id,
        status,
        result,
      });
    }
    throw new InvestigationError(
      "conflict",
      "Investigation is no longer running",
    );
  }

  const batch = metadata.batch
    ? await assertBatchSession({
        batchId: metadata.batch.id,
        sessionId: input.sessionId,
        supabase: input.supabase,
        userId: input.userId,
      })
    : null;
  if (metadata?.evidenceRequirements?.calendar) {
    const calendarCoverage = input.completion.result.sourceCoverage.find(
      (item) => item.source === "calendar",
    );
    const hasCalendarEvidence = input.completion.result.evidence.some(
      (item) => item.source === "calendar",
    );
    const { data: calendarAttempt, error: calendarAuditError } =
      await input.supabase
        .from("audit_logs")
        .select("id")
        .eq("user_id", input.userId)
        .in("action", [
          "agent.tool.calendar_list.completed",
          "agent.tool.calendar_list.failed",
        ])
        .contains("metadata", {
          sessionId: running.eve_session_id ?? "unknown",
        })
        .gte("created_at", batch?.created_at ?? running.created_at)
        .limit(1)
        .maybeSingle();
    if (calendarAuditError)
      throw new InvestigationError(
        "database",
        "Calendar evidence lookup failed",
      );
    if (!calendarAttempt)
      throw new InvestigationError(
        "conflict",
        "Calendar was not queried for this run",
      );
    if (calendarCoverage?.status === "not_relevant")
      throw new InvestigationError("conflict", "Calendar evidence is required");
    if (calendarCoverage?.status === "queried" && !hasCalendarEvidence)
      throw new InvestigationError(
        "conflict",
        "Queried Calendar requires a recorded finding",
      );
  }

  const status =
    input.completion.result.assessment === "needs_user_confirmation"
      ? "needs_user"
      : "completed";
  const { data, error } = await input.supabase
    .from("investigations")
    .update({
      status,
      assessment: input.completion.result.assessment,
      confidence: input.completion.result.confidence,
      result: input.completion.result as never,
      summary: input.completion.result.summary,
      completed_at: new Date().toISOString(),
    })
    .eq("id", input.completion.investigationId)
    .eq("user_id", input.userId)
    .eq("status", "running")
    .select("id")
    .maybeSingle();
  if (error)
    throw new InvestigationError("database", "Investigation update failed");
  if (!data) {
    const { data: existing } = await input.supabase
      .from("investigations")
      .select("id, status")
      .eq("id", input.completion.investigationId)
      .eq("user_id", input.userId)
      .maybeSingle();
    throw new InvestigationError(
      existing ? "conflict" : "not_found",
      existing
        ? "Investigation is no longer running"
        : "Investigation not found",
    );
  }
  await completeBatchCaseItem({
    investigationId: data.id,
    metadata,
    sessionId: input.sessionId,
    supabase: input.supabase,
    userId: input.userId,
  });
  return completeInvestigationOutputSchema.parse({
    investigationId: data.id,
    status,
    result: input.completion.result,
  });
}

async function assertBatchSession(input: {
  batchId: string;
  sessionId: string | undefined;
  supabase: Supabase;
  userId: string;
}) {
  if (!input.sessionId)
    throw new InvestigationError("not_found", "Investigation batch not found");
  const { data, error } = await input.supabase
    .from("proactive_investigation_batches")
    .select("id, created_at, eve_session_state")
    .eq("id", input.batchId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (error) throw new InvestigationError("database", "Batch lookup failed");
  if (!data || sessionIdFromState(data.eve_session_state) !== input.sessionId)
    throw new InvestigationError("not_found", "Investigation batch not found");
  return data;
}

async function completeBatchCaseItem(input: {
  investigationId: string;
  metadata: ReturnType<typeof investigationMetadataSchema.parse>;
  sessionId: string | undefined;
  supabase: Supabase;
  userId: string;
}) {
  const batch = input.metadata.batch;
  if (!batch) return;
  await assertBatchSession({
    batchId: batch.id,
    sessionId: input.sessionId,
    supabase: input.supabase,
    userId: input.userId,
  });
  const { data, error } = await input.supabase
    .from("proactive_investigation_batch_items")
    .update({ finding: null, status: "completed" })
    .eq("batch_id", batch.id)
    .eq("investigation_id", input.investigationId)
    .select("batch_id")
    .maybeSingle();
  if (error)
    throw new InvestigationError(
      "database",
      "Batch finding could not be saved",
    );
  if (!data)
    throw new InvestigationError("conflict", "Batch item is no longer active");
}

export function investigationAuditSummary(result: InvestigationResult) {
  const sourceCounts = {
    transaction: 0,
    gmail: 0,
    calendar: 0,
    web: 0,
    wallet: 0,
  };
  for (const item of result.evidence) sourceCounts[item.source] += 1;
  return {
    assessment: result.assessment,
    confidence: result.confidence,
    sourceCounts,
  };
}

const accountSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  mask: z.string().nullable(),
});
const transactionRowSchema = z.object({
  id: z.uuid(),
  amount: z.union([z.number(), z.string()]),
  merchant_name: z.string().nullable(),
  name: z.string(),
  iso_currency_code: z.string().nullable(),
  unofficial_currency_code: z.string().nullable(),
  date: z.string(),
  datetime: z.string().nullish(),
  authorized_date: z.string().nullish(),
  authorized_datetime: z.string().nullish(),
  pending: z.boolean(),
  category: z.unknown(),
  payment_channel: z.string().nullable(),
  location: z.unknown(),
  metadata: z.unknown().optional(),
  plaid_accounts: z.union([accountSchema, z.array(accountSchema)]),
});
const transactionSelect =
  "id, amount, merchant_name, name, iso_currency_code, unofficial_currency_code, date, datetime, authorized_date, authorized_datetime, pending, category, payment_channel, location, metadata, plaid_accounts!transactions_account_user_fk(id, name, mask)";

async function loadTransaction(input: {
  supabase: Supabase;
  transactionId: string;
  userId: string;
  includeRemoved?: boolean;
}): Promise<InvestigationTransaction> {
  let query = input.supabase
    .from("transactions")
    .select(transactionSelect)
    .eq("id", input.transactionId)
    .eq("user_id", input.userId);
  if (!input.includeRemoved) query = query.is("removed_at", null);
  const { data, error } = await query.maybeSingle();
  if (error)
    throw new InvestigationError("database", "Transaction lookup failed");
  if (!data) throw new InvestigationError("not_found", "Transaction not found");
  try {
    return normalizeTransactionRow(data);
  } catch {
    throw new InvestigationError(
      "database",
      "Transaction normalization failed",
    );
  }
}

function normalizeTransactionRow(value: unknown): InvestigationTransaction {
  const row = transactionRowSchema.parse(value);
  const account = Array.isArray(row.plaid_accounts)
    ? row.plaid_accounts[0]
    : row.plaid_accounts;
  if (!account) throw new Error("Missing account");
  const plaidAmount = Number(row.amount);
  return investigationTransactionSchema.parse({
    id: row.id,
    account,
    merchant: row.merchant_name,
    name: row.name,
    plaidAmount,
    amount: Math.abs(plaidAmount),
    direction: plaidAmount < 0 ? "inflow" : "outflow",
    currency: row.iso_currency_code ?? row.unofficial_currency_code,
    postedDate: row.date,
    postedDatetime: row.datetime ?? null,
    authorizedDate: row.authorized_date ?? null,
    authorizedDatetime:
      isPreciseAuthorizationTime(row.authorized_datetime) ||
      (typeof row.metadata === "object" &&
        row.metadata !== null &&
        "simulatedTransactionContext" in row.metadata &&
        row.metadata.simulatedTransactionContext === true)
        ? (row.authorized_datetime ?? null)
        : null,
    pending: row.pending,
    category: safeCategories(row.category),
    paymentChannel: row.payment_channel,
    ...(typeof row.metadata === "object" &&
    row.metadata !== null &&
    "baselineTiming" in row.metadata &&
    (row.metadata.baselineTiming === "after_connection" ||
      row.metadata.baselineTiming === "same_day_uncertain")
      ? { baselineTiming: row.metadata.baselineTiming }
      : {}),
    location: safeLocation(row.location),
  });
}

const caseSelect =
  "id, transaction_id, trigger_type, metadata, result, created_at, completed_at, updated_at";
const caseRowSchema = z.object({
  id: z.uuid(),
  transaction_id: z.uuid().nullable(),
  trigger_type: z.enum(["manual", "webhook"]),
  metadata: z.unknown(),
  result: investigationResultSchema,
  created_at: z.string(),
  completed_at: z.string().nullable(),
  updated_at: z.string(),
});
type CaseRow = z.infer<typeof caseRowSchema>;

async function contextFromRow(
  supabase: Supabase,
  userId: string,
  row: CaseRow,
  alertDeliveredAt: string | null = null,
): Promise<InvestigationContext> {
  const metadata = investigationMetadataSchema.parse(row.metadata ?? {});
  const state = metadata.case;
  const transaction =
    state?.transactionSnapshot ??
    (row.transaction_id
      ? await loadTransaction({
          supabase,
          userId,
          transactionId: row.transaction_id,
          includeRemoved: true,
        })
      : null);
  if (!transaction)
    throw new InvestigationError(
      "not_found",
      "Transaction context is unavailable",
    );
  return investigationContextSchema.parse({
    investigationId: row.id,
    transactionId: row.transaction_id ?? transaction.id,
    transaction,
    snapshotSource: state ? "at_start" : "current_transaction",
    triggerType: row.trigger_type,
    createdAt: row.created_at,
    completedAt: row.completed_at,
    alertDeliveredAt,
    result: row.result,
    actions: state?.actions ?? [],
    reminder: state?.reminder ?? null,
    batchId: metadata.batch?.id ?? null,
  });
}

async function loadOwnedCase(input: {
  supabase: Supabase;
  userId: string;
  investigationId: string;
}) {
  const { data, error } = await input.supabase
    .from("investigations")
    .select(caseSelect)
    .eq("id", input.investigationId)
    .eq("user_id", input.userId)
    .in("status", ["completed", "needs_user"])
    .not("result", "is", null)
    .maybeSingle();
  if (error)
    throw new InvestigationError("database", "Investigation lookup failed");
  if (!data)
    throw new InvestigationError("not_found", "Investigation not found");
  return caseRowSchema.parse(data);
}

export async function getOwnedInvestigationContext(input: {
  supabase: Supabase;
  userId: string;
  investigationId: string;
}) {
  return contextFromRow(
    input.supabase,
    input.userId,
    await loadOwnedCase(input),
  );
}

export async function findInvestigationContexts(input: {
  query: FindInvestigationContextsInput;
  supabase: Supabase;
  userId: string;
}) {
  const { selector } = findInvestigationContextsInputSchema.parse(input.query);
  const delivered = new Map<string, string>();
  if (selector.kind === "recent_alerts") {
    let batches = input.supabase
      .from("proactive_investigation_batches")
      .select("id, delivered_at")
      .eq("user_id", input.userId)
      .not("delivered_at", "is", null);
    if (selector.before) batches = batches.lt("delivered_at", selector.before);
    const { data: batchRows, error } = await batches
      .order("delivered_at", { ascending: false })
      .limit(selector.limit);
    if (error) throw new InvestigationError("database", "Alert lookup failed");
    const batchIds = (batchRows ?? []).map((batch) => batch.id);
    if (batchIds.length > 0) {
      const { data: members, error: memberError } = await input.supabase
        .from("proactive_investigation_batch_items")
        .select("batch_id, investigation_id")
        .in("batch_id", batchIds)
        .not("investigation_id", "is", null);
      if (memberError)
        throw new InvestigationError("database", "Alert lookup failed");
      const deliveredAtByBatch = new Map(
        (batchRows ?? [])
          .filter((batch) => batch.delivered_at)
          .map((batch) => [batch.id, batch.delivered_at as string]),
      );
      for (const member of members ?? []) {
        const deliveredAt = deliveredAtByBatch.get(member.batch_id);
        if (member.investigation_id && deliveredAt)
          delivered.set(member.investigation_id, deliveredAt);
      }
    }
    if (delivered.size === 0)
      return findInvestigationContextsOutputSchema.parse({
        cases: [],
        nextBefore: null,
      });
  }
  let query = input.supabase
    .from("investigations")
    .select(caseSelect)
    .eq("user_id", input.userId)
    .in("status", ["completed", "needs_user"])
    .not("result", "is", null);
  if (selector.kind === "recent_alerts")
    query = query.in("id", [...delivered.keys()]);
  if (selector.kind === "investigation")
    query = query.eq("id", selector.investigationId);
  if (selector.kind === "transaction")
    query = query.eq("transaction_id", selector.transactionId);
  if (selector.kind === "recent" && selector.before)
    query = query.lt("created_at", selector.before);
  const limit = selector.kind === "investigation" ? 1 : selector.limit;
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error)
    throw new InvestigationError("database", "Investigation lookup failed");
  const cases: InvestigationContext[] = [];
  for (const value of data ?? []) {
    try {
      cases.push(
        await contextFromRow(
          input.supabase,
          input.userId,
          caseRowSchema.parse(value),
          delivered.get(value.id) ?? null,
        ),
      );
    } catch (error) {
      if (!(error instanceof InvestigationError && error.kind === "not_found"))
        throw error;
    }
  }
  if (selector.kind === "recent_alerts")
    cases.sort((a, b) =>
      (b.alertDeliveredAt ?? "").localeCompare(a.alertDeliveredAt ?? ""),
    );
  return findInvestigationContextsOutputSchema.parse({
    cases,
    nextBefore:
      cases.length === limit
        ? ((selector.kind === "recent_alerts"
            ? cases.at(-1)?.alertDeliveredAt
            : cases.at(-1)?.createdAt) ?? null)
        : null,
  });
}

async function saveCaseState(input: {
  supabase: Supabase;
  userId: string;
  row: CaseRow;
  state: InvestigationCaseState;
}) {
  const metadata = investigationMetadataSchema.parse(input.row.metadata ?? {});
  const { data, error } = await input.supabase
    .from("investigations")
    .update({ metadata: toJson({ ...metadata, case: input.state }) })
    .eq("id", input.row.id)
    .eq("user_id", input.userId)
    .eq("updated_at", input.row.updated_at)
    .select("id")
    .maybeSingle();
  if (error)
    throw new InvestigationError(
      "database",
      "Investigation action could not be saved",
    );
  if (!data)
    throw new InvestigationError(
      "conflict",
      "Investigation changed; load it again before retrying",
    );
}

export async function applyInvestigationAction(input: {
  command: InvestigationActionInput;
  sessionId: string;
  supabase: Supabase;
  userId: string;
  now?: Date;
}) {
  const command = investigationActionInputSchema.parse(input.command);
  const row = await loadOwnedCase({
    ...input,
    investigationId: command.investigationId,
  });
  const context = await contextFromRow(input.supabase, input.userId, row);
  const metadata = investigationMetadataSchema.parse(row.metadata ?? {});
  const now = input.now ?? new Date();
  const base = {
    id: randomUUID(),
    at: now.toISOString(),
    transactionId: context.transactionId,
  };
  const state: InvestigationCaseState = metadata.case ?? {
    transactionSnapshot: context.transaction,
    actions: [],
    reminder: null,
  };
  let record: InvestigationActionRecord;
  let reminder = null;
  let run: Awaited<ReturnType<typeof startInvestigation>> | null = null;
  switch (command.action.kind) {
    case "recognized":
      record = { ...base, kind: "recognized" };
      break;
    case "unrecognized":
      record = { ...base, kind: "unrecognized" };
      break;
    case "remind_later": {
      const when = command.action.when;
      const dueAt =
        when.kind === "after"
          ? new Date(now.getTime() + when.minutes * 60_000)
          : new Date(when.datetime);
      if (dueAt.getTime() <= now.getTime())
        throw new InvestigationError(
          "conflict",
          "Reminder time must be in the future",
        );
      reminder = {
        id: randomUUID(),
        dueAt: dueAt.toISOString(),
        deliveredAt: null,
      };
      record = {
        ...base,
        kind: "remind_later",
        reminderId: reminder.id,
        dueAt: reminder.dueAt,
      };
      break;
    }
    case "investigate_further": {
      run = await startInvestigation({
        ...input,
        transactionId: context.transactionId,
        followUpOf: row.id,
      });
      record = {
        ...base,
        kind: "investigate_further",
        followUpInvestigationId: run.investigationId,
      };
      break;
    }
  }
  const nextState = {
    ...state,
    actions: [...state.actions, record].slice(-50),
    reminder,
  };
  await saveCaseState({ ...input, row, state: nextState });
  if (run)
    return investigationActionOutputSchema.parse({
      kind: "investigation_started",
      priorInvestigationId: row.id,
      run,
    });
  const nextContext = { ...context, actions: nextState.actions, reminder };
  return investigationActionOutputSchema.parse(
    reminder
      ? { kind: "reminder_scheduled", context: nextContext, reminder }
      : { kind: "recorded", context: nextContext },
  );
}

export async function markInvestigationReminderDelivered(input: {
  supabase: Supabase;
  userId: string;
  investigationId: string;
  reminderId: string;
  deliveredAt: string;
}) {
  const row = await loadOwnedCase(input);
  const metadata = investigationMetadataSchema.parse(row.metadata ?? {});
  const state = metadata.case;
  if (
    !state?.reminder ||
    state.reminder.id !== input.reminderId ||
    state.reminder.deliveredAt
  )
    return false;
  await saveCaseState({
    ...input,
    row,
    state: {
      ...state,
      reminder: { ...state.reminder, deliveredAt: input.deliveredAt },
    },
  });
  return true;
}
