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
  parentInvestigationId?: string;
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
  if (input.parentInvestigationId) {
    const { data: parent, error: parentError } = await input.supabase
      .from("investigations")
      .select("id, transaction_id, status, assessment, confidence, summary")
      .eq("id", input.parentInvestigationId)
      .eq("user_id", input.userId)
      .maybeSingle();
    if (parentError)
      throw new InvestigationError("database", "Parent lookup failed");
    if (!parent) throw new InvestigationError("not_found", "Parent not found");
    if (
      parent.transaction_id !== input.transactionId ||
      parent.status === "running" ||
      !parent.assessment ||
      !parent.confidence ||
      !parent.summary
    ) {
      throw new InvestigationError("conflict", "Parent cannot be continued");
    }
    previousAssessment = {
      investigationId: parent.id,
      assessment: parent.assessment as InvestigationResult["assessment"],
      confidence: parent.confidence as InvestigationResult["confidence"],
      summary: parent.summary,
    };
  }

  const { data: investigation, error: insertError } = await input.supabase
    .from("investigations")
    .insert({
      user_id: input.userId,
      transaction_id: input.transactionId,
      trigger_type: "manual",
      status: "running",
      eve_session_id: input.sessionId,
      parent_investigation_id: input.parentInvestigationId,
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
  });
}

export async function completeInvestigation(input: {
  completion: CompleteInvestigationInput;
  supabase: Supabase;
  userId: string;
}) {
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
