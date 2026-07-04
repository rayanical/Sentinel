import {
  type CompleteInvestigationInput,
  completeInvestigationOutputSchema,
  type InvestigationResult,
  investigationTransactionSchema,
  startInvestigationOutputSchema,
} from "@sentinel/schemas";
import type { createSupabaseServiceClient } from "../lib/supabase";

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
}) {
  const { data: transaction, error } = await input.supabase
    .from("transactions")
    .select(
      "id, amount, merchant_name, name, iso_currency_code, unofficial_currency_code, date, datetime, pending, category, payment_channel, location, plaid_accounts!transactions_account_user_fk(id, name, mask)",
    )
    .eq("id", input.transactionId)
    .eq("user_id", input.userId)
    .is("removed_at", null)
    .maybeSingle();
  if (error)
    throw new InvestigationError("database", "Transaction lookup failed");
  if (!transaction)
    throw new InvestigationError("not_found", "Transaction not found");

  const accountValue = transaction.plaid_accounts;
  const account = Array.isArray(accountValue) ? accountValue[0] : accountValue;
  if (!account)
    throw new InvestigationError("database", "Account lookup failed");
  const plaidAmount = Number(transaction.amount);
  let normalizedTransaction: ReturnType<
    typeof investigationTransactionSchema.parse
  >;
  try {
    normalizedTransaction = investigationTransactionSchema.parse({
      id: transaction.id,
      account: { id: account.id, name: account.name, mask: account.mask },
      merchant: transaction.merchant_name,
      name: transaction.name,
      plaidAmount,
      amount: Math.abs(plaidAmount),
      direction: plaidAmount < 0 ? "inflow" : "outflow",
      currency:
        transaction.iso_currency_code ?? transaction.unofficial_currency_code,
      date: transaction.date,
      datetime: transaction.datetime,
      pending: transaction.pending,
      category: safeCategories(transaction.category),
      paymentChannel: transaction.payment_channel,
      location: safeLocation(transaction.location),
    });
  } catch {
    throw new InvestigationError(
      "database",
      "Transaction normalization failed",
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
      metadata: { evidenceRequirements },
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

  const metadata = running.metadata as {
    evidenceRequirements?: { calendar?: boolean };
  } | null;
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
