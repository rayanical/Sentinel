import { type WalletEvidence, walletEvidenceSchema } from "@sentinel/schemas";
import type { createSupabaseServiceClient } from "../lib/supabase";
import {
  isTrustworthyWalletMatch,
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
    .select("id, authorized_datetime, datetime")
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

  const time = transaction.authorized_datetime ?? transaction.datetime;
  const transactionTime = time
    ? {
        value: time,
        basis: transaction.authorized_datetime ? "authorized" : "posted",
      }
    : null;
  let nearby: Array<NonNullable<typeof exact>> = [];
  if (time && Number.isFinite(Date.parse(time))) {
    const center = Date.parse(time);
    const { data, error: nearbyError } = await supabase
      .from("wallet_events")
      .select(EVENT_FIELDS)
      .eq("user_id", input.userId)
      .gte("occurred_at", new Date(center - WINDOW_MS).toISOString())
      .lte("occurred_at", new Date(center + WINDOW_MS).toISOString())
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
    ...nearby.map((event) => ({ event, relation: "nearby" })),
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
