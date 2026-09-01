import { randomUUID } from "node:crypto";
import { createSupabaseServiceClient } from "../src/lib/supabase";
import {
  reconcilePlaidTransactions,
  reconcileWalletEvent,
} from "../src/services/wallet-reconciliation";

const supabase = createSupabaseServiceClient();
const pendingPlaidId = `wallet-harness-pending-${randomUUID()}`;
const postedPlaidId = `wallet-harness-posted-${randomUUID()}`;
let walletEventId: string | null = null;
const transactionIds: string[] = [];

try {
  const { data: installation, error: installationError } = await supabase
    .from("wallet_installations")
    .select("id, user_id")
    .eq("enabled", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (installationError || !installation)
    throw new Error("Create a Wallet installation before running the harness");
  const { data: account, error: accountError } = await supabase
    .from("plaid_accounts")
    .select("id, plaid_item_id")
    .eq("user_id", installation.user_id)
    .limit(1)
    .maybeSingle();
  if (accountError || !account)
    throw new Error(
      "Connect a Plaid Sandbox account before running the harness",
    );

  const occurredAt = new Date();
  const { data: wallet, error: walletError } = await supabase
    .from("wallet_events")
    .insert({
      amount: 20,
      currency: "USD",
      event_key: `wallet-harness-${randomUUID()}`,
      installation_id: installation.id,
      merchant: "Demo Cafe",
      occurred_at: occurredAt.toISOString(),
      user_id: installation.user_id,
    })
    .select("id")
    .single();
  if (walletError) throw walletError;
  walletEventId = wallet.id;

  const { data: pending, error: pendingError } = await supabase
    .from("transactions")
    .insert({
      amount: 20,
      authorized_datetime: new Date(
        occurredAt.getTime() + 30_000,
      ).toISOString(),
      date: occurredAt.toISOString().slice(0, 10),
      iso_currency_code: "USD",
      merchant_name: "Demo Cafe",
      name: "DEMO CAFE",
      pending: true,
      plaid_account_id: account.id,
      plaid_item_id: account.plaid_item_id,
      plaid_transaction_id: pendingPlaidId,
      user_id: installation.user_id,
    })
    .select("id")
    .single();
  if (pendingError) throw pendingError;
  transactionIds.push(pending.id);
  const provisional = await reconcileWalletEvent(supabase, wallet.id);

  const { data: posted, error: postedError } = await supabase
    .from("transactions")
    .insert({
      amount: 24,
      authorized_datetime: new Date(
        occurredAt.getTime() + 30_000,
      ).toISOString(),
      date: occurredAt.toISOString().slice(0, 10),
      iso_currency_code: "USD",
      merchant_name: "Demo Cafe",
      metadata: { pendingTransactionId: pendingPlaidId },
      name: "DEMO CAFE",
      pending: false,
      plaid_account_id: account.id,
      plaid_item_id: account.plaid_item_id,
      plaid_transaction_id: postedPlaidId,
      user_id: installation.user_id,
    })
    .select("id")
    .single();
  if (postedError) throw postedError;
  transactionIds.push(posted.id);
  await reconcilePlaidTransactions(supabase, {
    plaidTransactionIds: [postedPlaidId],
    userId: installation.user_id,
  });
  const { data: final, error: finalError } = await supabase
    .from("wallet_events")
    .select(
      "match_confidence, match_reasons, match_status, matched_transaction_id",
    )
    .eq("id", wallet.id)
    .single();
  if (finalError) throw finalError;

  console.log(
    JSON.stringify(
      {
        final,
        provisionalStatus: provisional?.status,
        scenario: "pending authorization plus $4 tip",
      },
      null,
      2,
    ),
  );
} finally {
  if (walletEventId)
    await supabase.from("wallet_events").delete().eq("id", walletEventId);
  if (transactionIds.length > 0)
    await supabase.from("transactions").delete().in("id", transactionIds);
}
