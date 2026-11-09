import { type WalletEvidence, walletEvidenceSchema } from "@sentinel/schemas";
import type { createSupabaseServiceClient } from "../lib/supabase";
import { isPreciseAuthorizationTime } from "./plaid-baseline";
import {
  isTrustworthyWalletMatch,
  merchantScore,
  walletCandidatesNear,
} from "./wallet-reconciliation";

type Supabase = ReturnType<typeof createSupabaseServiceClient>;
const WINDOW_MS = 12 * 60 * 60 * 1_000;
const EVENT_FIELDS =
  "id, amount, currency, merchant, occurred_at, city, region, country, match_status, match_confidence, matched_transaction_id";

/** Returns only user-scoped, coarse Wallet evidence for an owned transaction. */
export async function getWalletEvidence(
  supabase: Supabase,
  input: { userId: string; transactionId: string },
): Promise<WalletEvidence | null> {
  const { data: transaction, error } = await supabase
    .from("transactions")
    .select(
      "id, amount, iso_currency_code, unofficial_currency_code, merchant_name, name, date, authorized_date, authorized_datetime, datetime",
    )
    .eq("user_id", input.userId)
    .eq("id", input.transactionId)
    .is("removed_at", null)
    .maybeSingle();
  if (error) throw error;
  if (!transaction) return null;

  const { data: exact, error: exactError } = await supabase
    .from("wallet_events")
    .select(EVENT_FIELDS)
    .eq("user_id", input.userId)
    .eq("matched_transaction_id", transaction.id)
    .maybeSingle();
  if (exactError) throw exactError;
  let trusted = false;
  if (
    exact &&
    exact.match_confidence === "high" &&
    (exact.match_status === "matched" || exact.match_status === "provisional")
  ) {
    const candidates = await walletCandidatesNear(
      supabase,
      input.userId,
      new Date(exact.occurred_at),
    );
    trusted = isTrustworthyWalletMatch(
      {
        id: exact.id,
        amount: Number(exact.amount),
        currency: exact.currency,
        merchant: exact.merchant,
        occurredAt: exact.occurred_at,
      },
      transaction.id,
      candidates,
    );
  }

  const dateOnly = !isPreciseAuthorizationTime(transaction.authorized_datetime);
  const time = dateOnly
    ? transaction.datetime
    : transaction.authorized_datetime;
  const transactionTime = time
    ? {
        value: time,
        basis: dateOnly ? "posted" : "authorized",
      }
    : null;
  let nearby: Array<NonNullable<typeof exact>> = [];
  const fallbackDate = transaction.authorized_date ?? transaction.date;
  const center =
    time && !dateOnly
      ? Date.parse(time)
      : Date.parse(`${fallbackDate}T12:00:00Z`);
  if (Number.isFinite(center)) {
    const range = dateOnly ? 36 * 60 * 60 * 1000 : WINDOW_MS;
    const { data, error: nearbyError } = await supabase
      .from("wallet_events")
      .select(EVENT_FIELDS)
      .eq("user_id", input.userId)
      .gte("occurred_at", new Date(center - range).toISOString())
      .lte("occurred_at", new Date(center + range).toISOString())
      .order("occurred_at", { ascending: false })
      .limit(20);
    if (nearbyError) throw nearbyError;
    nearby = data.filter((event) => event.id !== exact?.id);
  }
  const observations = [
    ...(exact
      ? [
          {
            event: exact,
            relation: trusted ? "trusted_match" : "possible_match",
          },
        ]
      : []),
    ...nearby.map((event) => ({
      event,
      relation:
        dateOnly && isPossibleDateOnlyWalletMatch({ transaction, event })
          ? "possible_match"
          : "nearby",
    })),
  ].map(({ event, relation }) => ({
    eventId: event.id,
    relation,
    occurredAt: event.occurred_at,
    city: event.city,
    region: event.region,
    country: event.country,
    matchStatus: event.match_status,
    matchConfidence: event.match_confidence,
  }));
  return walletEvidenceSchema.parse({
    hasTrustedMatch: trusted,
    transactionTime,
    observations,
  });
}

export function isPossibleDateOnlyWalletMatch(input: {
  transaction: {
    amount: number | string;
    iso_currency_code: string | null;
    unofficial_currency_code: string | null;
    merchant_name: string | null;
    name: string;
  };
  event: {
    amount: number | string;
    currency: string | null;
    merchant: string | null;
  };
}) {
  const currency =
    input.transaction.iso_currency_code ??
    input.transaction.unofficial_currency_code;
  return (
    currency !== null &&
    input.event.currency === currency &&
    Number(input.event.amount) === Math.abs(Number(input.transaction.amount)) &&
    (merchantScore(
      input.event.merchant,
      input.transaction.merchant_name ?? input.transaction.name,
    ) ?? 0) >= 0.8
  );
}
