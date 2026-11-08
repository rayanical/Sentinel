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
import type { createSupabaseServiceClient } from "../lib/supabase";
import { toJson } from "./plaid-items";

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
}) {
  const normalizedTransaction = await loadTransaction(input);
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
      trigger_type: "manual",
      status: "running",
      eve_session_id: input.sessionId,
      metadata: toJson({
        evidenceRequirements,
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

  return startInvestigationOutputSchema.parse({
    investigationId: investigation.id,
    status: "running",
    transaction: normalizedTransaction,
    previousAssessment,
    evidenceRequirements,
  });
}

export async function completeInvestigation(input: {
  completion: CompleteInvestigationInput;
  supabase: Supabase;
  userId: string;
}) {
  const { data: running, error: lookupError } = await input.supabase
    .from("investigations")
    .select("id, metadata, created_at, eve_session_id")
    .eq("id", input.completion.investigationId)
    .eq("user_id", input.userId)
    .eq("status", "running")
    .maybeSingle();
  if (lookupError)
    throw new InvestigationError("database", "Investigation lookup failed");
  if (!running)
    throw new InvestigationError(
      "conflict",
      "Investigation is no longer running",
    );

  const metadata = investigationMetadataSchema.parse(running.metadata ?? {});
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
        .gte("created_at", running.created_at)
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
  return completeInvestigationOutputSchema.parse({
    investigationId: data.id,
    status,
    result: input.completion.result,
  });
}

export function investigationAuditSummary(result: InvestigationResult) {
  const sourceCounts = { transaction: 0, gmail: 0, calendar: 0, web: 0 };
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
  plaid_accounts: z.union([accountSchema, z.array(accountSchema)]),
});
const transactionSelect =
  "id, amount, merchant_name, name, iso_currency_code, unofficial_currency_code, date, datetime, authorized_date, authorized_datetime, pending, category, payment_channel, location, plaid_accounts!transactions_account_user_fk(id, name, mask)";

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
    const row = transactionRowSchema.parse(data);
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
      authorizedDatetime: row.authorized_datetime ?? null,
      pending: row.pending,
      category: safeCategories(row.category),
      paymentChannel: row.payment_channel,
      location: safeLocation(row.location),
    });
  } catch {
    throw new InvestigationError(
      "database",
      "Transaction normalization failed",
    );
  }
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
    let jobs = input.supabase
      .from("proactive_investigation_jobs")
      .select("investigation_id, delivered_at")
      .eq("user_id", input.userId)
      .not("delivered_at", "is", null)
      .not("investigation_id", "is", null);
    if (selector.before) jobs = jobs.lt("delivered_at", selector.before);
    const { data, error } = await jobs
      .order("delivered_at", { ascending: false })
      .limit(selector.limit);
    if (error) throw new InvestigationError("database", "Alert lookup failed");
    for (const job of data ?? [])
      if (job.investigation_id && job.delivered_at)
        delivered.set(job.investigation_id, job.delivered_at);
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
