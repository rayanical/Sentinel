import type { Json } from "@sentinel/db";
import { chunks } from "../lib/chunks";
import type { createSupabaseServiceClient } from "../lib/supabase";
import { isPreciseAuthorizationTime } from "./plaid-baseline";

type Supabase = ReturnType<typeof createSupabaseServiceClient>;
const WINDOW_MS = 30 * 60 * 1_000;
const MINIMUM_SCORE = 65;
const AMBIGUITY_MARGIN = 10;

export type WalletCandidate = {
  amount: number;
  authorizedDatetime: string | null;
  currency: string | null;
  datetime: string | null;
  id: string;
  merchant: string | null;
  name: string;
  pending: boolean;
};

export type WalletObservation = {
  amount: number;
  currency: string | null;
  id: string;
  merchant: string | null;
  occurredAt: string;
};

export type CandidateScore = {
  amountDifference: number;
  candidate: WalletCandidate;
  merchantSimilarity: number | null;
  reasons: string[];
  score: number;
  timeDeltaSeconds: number;
};

export function chooseWalletMatch(
  wallet: WalletObservation,
  candidates: WalletCandidate[],
) {
  const ranked = candidates
    .flatMap((candidate) => {
      const scored = scoreWalletCandidate(wallet, candidate);
      return scored ? [scored] : [];
    })
    .sort((left, right) => right.score - left.score);
  const best = ranked[0];
  if (!best || best.score < MINIMUM_SCORE)
    return { ranked, status: "unmatched" as const };
  const second = ranked[1];
  if (
    second &&
    second.score >= MINIMUM_SCORE &&
    best.score - second.score < AMBIGUITY_MARGIN
  ) {
    return { ranked, status: "ambiguous" as const };
  }
  return {
    confidence: best.score >= 80 ? ("high" as const) : ("medium" as const),
    match: best,
    ranked,
    status: best.candidate.pending
      ? ("provisional" as const)
      : ("matched" as const),
  };
}

export function scoreWalletCandidate(
  wallet: WalletObservation,
  candidate: WalletCandidate,
): CandidateScore | null {
  const candidateTime = candidate.authorizedDatetime ?? candidate.datetime;
  if (!candidateTime) return null;
  const timeDeltaSeconds = Math.abs(
    (new Date(candidateTime).getTime() -
      new Date(wallet.occurredAt).getTime()) /
      1_000,
  );
  if (
    !Number.isFinite(timeDeltaSeconds) ||
    timeDeltaSeconds > WINDOW_MS / 1_000
  )
    return null;
  const amountDifference = roundMoney(candidate.amount - wallet.amount);
  if (Math.abs(amountDifference) > 0.01) return null;
  if (
    wallet.currency &&
    candidate.currency &&
    wallet.currency !== candidate.currency
  )
    return null;

  let score = 45;
  const reasons = ["amount_exact"];
  if (wallet.currency && candidate.currency) {
    score += 10;
    reasons.push("currency_exact");
  }
  if (timeDeltaSeconds <= 120) {
    score += 25;
    reasons.push("time_within_2m");
  } else if (timeDeltaSeconds <= 900) {
    score += 18;
    reasons.push("time_within_15m");
  } else {
    score += 8;
    reasons.push("time_within_30m");
  }

  const merchantSimilarity = merchantScore(
    wallet.merchant,
    candidate.merchant ?? candidate.name,
  );
  if (merchantSimilarity != null) {
    if (merchantSimilarity >= 0.8) {
      score += 20;
      reasons.push("merchant_strong");
    } else if (merchantSimilarity >= 0.5) {
      score += 12;
      reasons.push("merchant_compatible");
    } else if (merchantSimilarity < 0.3) {
      score -= 20;
      reasons.push("merchant_conflict");
    }
  }

  return {
    amountDifference,
    candidate,
    merchantSimilarity,
    reasons,
    score: Math.max(0, Math.min(100, score)),
    timeDeltaSeconds: Math.round(timeDeltaSeconds),
  };
}

export async function reconcileWalletEvent(
  supabase: Supabase,
  walletEventId: string,
) {
  const { data: event, error } = await supabase
    .from("wallet_events")
    .select("id, user_id, amount, currency, merchant, occurred_at")
    .eq("id", walletEventId)
    .maybeSingle();
  if (error) throw error;
  if (!event) return null;
  const occurredAt = new Date(event.occurred_at);
  const transactions = await walletCandidatesNear(
    supabase,
    event.user_id,
    occurredAt,
  );
  const decision = chooseWalletMatch(
    {
      amount: Number(event.amount),
      currency: event.currency,
      id: event.id,
      merchant: event.merchant,
      occurredAt: event.occurred_at,
    },
    transactions,
  );
  const best =
    decision.status === "provisional" || decision.status === "matched"
      ? decision.match
      : null;
  const { error: updateError } = await supabase
    .from("wallet_events")
    .update({
      match_confidence:
        decision.status === "provisional" || decision.status === "matched"
          ? decision.confidence
          : null,
      match_reasons: (best?.reasons ??
        decision.ranked.slice(0, 3).map((item) => ({
          reasons: item.reasons,
          score: item.score,
          transactionId: item.candidate.id,
        }))) as Json,
      match_score: best?.score ?? decision.ranked[0]?.score ?? null,
      match_status: decision.status,
      matched_at: best ? new Date().toISOString() : null,
      matched_transaction_id: best?.candidate.id ?? null,
    })
    .eq("id", event.id);
  if (updateError) throw updateError;
  return decision;
}

export async function walletCandidatesNear(
  supabase: Supabase,
  userId: string,
  occurredAt: Date,
) {
  const from = new Date(occurredAt.getTime() - WINDOW_MS).toISOString();
  const to = new Date(occurredAt.getTime() + WINDOW_MS).toISOString();
  // Walk every page: a truncated candidate set can turn an ambiguous match into
  // a falsely confident one. Authorization time can precede the posting date.
  const transactions: WalletCandidate[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error: transactionError } = await supabase
      .from("transactions")
      .select(
        "id, amount, iso_currency_code, merchant_name, name, pending, datetime, authorized_datetime",
      )
      .eq("user_id", userId)
      .is("removed_at", null)
      .or(
        `and(authorized_datetime.gte.${from},authorized_datetime.lte.${to}),and(authorized_datetime.is.null,datetime.gte.${from},datetime.lte.${to})`,
      )
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (transactionError) throw transactionError;
    transactions.push(
      ...data.map((transaction) => ({
        amount: Number(transaction.amount),
        authorizedDatetime: transaction.authorized_datetime,
        currency: transaction.iso_currency_code,
        datetime: transaction.datetime,
        id: transaction.id,
        merchant: transaction.merchant_name,
        name: transaction.name,
        pending: transaction.pending,
      })),
    );
    if (data.length < pageSize) break;
  }
  return transactions;
}

export function isTrustworthyWalletMatch(
  wallet: WalletObservation,
  transactionId: string,
  candidates: WalletCandidate[],
) {
  const decision = chooseWalletMatch(wallet, candidates);
  if (decision.status !== "matched" && decision.status !== "provisional")
    return false;
  const { match } = decision;
  return (
    match.candidate.id === transactionId &&
    isPreciseAuthorizationTime(match.candidate.authorizedDatetime) &&
    (match.reasons.includes("time_within_2m") ||
      match.reasons.includes("time_within_15m")) &&
    match.amountDifference === 0 &&
    wallet.currency !== null &&
    wallet.currency === match.candidate.currency &&
    match.merchantSimilarity !== null &&
    match.merchantSimilarity >= 0.8 &&
    decision.ranked.filter((candidate) => candidate.score >= MINIMUM_SCORE)
      .length === 1
  );
}

export async function reconcilePlaidTransactions(
  supabase: Supabase,
  input: { plaidTransactionIds: string[]; userId: string },
) {
  if (input.plaidTransactionIds.length === 0) return [];
  const results = [];
  for (const ids of chunks(input.plaidTransactionIds)) {
    const { data: transactions, error } = await supabase
      .from("transactions")
      .select("id, amount, metadata, plaid_transaction_id")
      .eq("user_id", input.userId)
      .in("plaid_transaction_id", ids);
    if (error) throw error;
    for (const transaction of transactions) {
      const pendingPlaidId = metadataText(
        transaction.metadata,
        "pendingTransactionId",
      );
      if (pendingPlaidId) {
        const { data: pending } = await supabase
          .from("transactions")
          .select("id, amount")
          .eq("user_id", input.userId)
          .eq("plaid_transaction_id", pendingPlaidId)
          .maybeSingle();
        if (pending) {
          const { data: inherited, error: inheritError } = await supabase
            .from("wallet_events")
            .update({
              match_reasons: pendingReplacementReasons(
                Number(pending.amount),
                Number(transaction.amount),
              ),
              match_status: "matched",
              matched_at: new Date().toISOString(),
              matched_transaction_id: transaction.id,
            })
            .eq("user_id", input.userId)
            .eq("matched_transaction_id", pending.id)
            .select("id");
          if (inheritError) throw inheritError;
          if (inherited.length > 0) {
            results.push({
              status: "inherited" as const,
              transactionId: transaction.id,
            });
            continue;
          }
        }
      }

      const transactionTimeWindow = await walletEventsNearTransaction(
        supabase,
        input.userId,
        transaction.id,
      );
      for (const eventId of transactionTimeWindow)
        results.push(await reconcileWalletEvent(supabase, eventId));
    }
  }
  return results;
}

async function walletEventsNearTransaction(
  supabase: Supabase,
  userId: string,
  transactionId: string,
) {
  const { data: transaction, error } = await supabase
    .from("transactions")
    .select("datetime, authorized_datetime")
    .eq("id", transactionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  const value = transaction?.authorized_datetime ?? transaction?.datetime;
  if (!value) return [];
  const center = new Date(value).getTime();
  const { data, error: walletError } = await supabase
    .from("wallet_events")
    .select("id")
    .eq("user_id", userId)
    .gte("occurred_at", new Date(center - WINDOW_MS).toISOString())
    .lte("occurred_at", new Date(center + WINDOW_MS).toISOString())
    .in("match_status", ["unmatched", "ambiguous", "provisional"]);
  if (walletError) throw walletError;
  return data.map((event) => event.id);
}

export function merchantScore(left: string | null, right: string | null) {
  const a = normalizeMerchant(left);
  const b = normalizeMerchant(right);
  if (!a || !b) return null;
  if (a.includes(b) || b.includes(a)) return 1;
  const leftPairs = bigrams(a);
  const rightPairs = bigrams(b);
  let overlap = 0;
  const remaining = [...rightPairs];
  for (const pair of leftPairs) {
    const index = remaining.indexOf(pair);
    if (index >= 0) {
      overlap += 1;
      remaining.splice(index, 1);
    }
  }
  return (2 * overlap) / (leftPairs.length + rightPairs.length || 1);
}

function normalizeMerchant(value: string | null) {
  return (
    value
      ?.toLowerCase()
      .replace(/\b(inc|llc|corp|company|store|payment)\b/g, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim() ?? ""
  );
}

function bigrams(value: string) {
  const compact = value.replace(/\s+/g, "");
  if (compact.length < 2) return [compact];
  return Array.from({ length: compact.length - 1 }, (_, index) =>
    compact.slice(index, index + 2),
  );
}

function metadataText(metadata: Json, key: string) {
  return metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? typeof metadata[key] === "string"
      ? metadata[key]
      : null
    : null;
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

export function pendingReplacementReasons(
  pendingAmount: number,
  finalAmount: number,
) {
  const difference = roundMoney(finalAmount - pendingAmount);
  return [
    "pending_replaced",
    difference === 0 ? "amount_unchanged" : `final_amount_delta:${difference}`,
  ];
}
