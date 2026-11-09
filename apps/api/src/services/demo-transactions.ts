import { randomBytes } from "node:crypto";
import { parseServerEnv } from "@sentinel/config";
import {
  SandboxItemFireWebhookRequestWebhookCodeEnum,
  WebhookType,
} from "plaid";
import { createPlaidClient } from "../lib/plaid";
import { createSupabaseServiceClient } from "../lib/supabase";
import { getPlaidAccessToken } from "./plaid-items";
import { isWalletSecretValid } from "./wallet-telemetry";

export class DemoTransactionError extends Error {
  constructor(
    public readonly kind: "unavailable" | "unauthorized" | "no_item",
  ) {
    super(kind);
  }
}

export async function createDemoTransaction(input: {
  installationId: string;
  secret: string;
  merchant: string;
  amount: number;
  currency: string;
  authorizedAt?: string;
  city?: string;
  region?: string;
  country?: string;
  paymentChannel?: "in store" | "online" | "other";
  merchantWebsite?: string;
}) {
  const env = parseServerEnv(process.env);
  if (
    !env.DEMO_TRANSACTIONS_ENABLED ||
    env.PLAID_ENV !== "sandbox" ||
    !env.PROACTIVE_INVESTIGATIONS_ENABLED
  )
    throw new DemoTransactionError("unavailable");

  const supabase = createSupabaseServiceClient();
  const { data: installation, error: installationError } = await supabase
    .from("wallet_installations")
    .select("user_id, secret_hash, demo_secret_hash, enabled")
    .eq("id", input.installationId)
    .maybeSingle();
  if (installationError) throw installationError;
  if (
    !installation?.enabled ||
    !isWalletSecretValid(input.secret, installation)
  )
    throw new DemoTransactionError("unauthorized");

  const { data: item, error: itemError } = await supabase
    .from("plaid_items")
    .select("id")
    .eq("user_id", installation.user_id)
    .eq("status", "active")
    .not("sync_cursor", "is", null)
    .order("transactions_last_synced_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (itemError) throw itemError;
  if (!item) throw new DemoTransactionError("no_item");

  const accessToken = await getPlaidAccessToken(supabase, item.id);
  const plaid = createPlaidClient();
  const authorizedAt = input.authorizedAt ?? new Date().toISOString();
  const today = authorizedAt.slice(0, 10);
  const marker = `SDEMO${randomBytes(6).toString("hex")}`;
  const { error: contextError } = await supabase
    .from("demo_transaction_context")
    .insert({
      marker,
      user_id: installation.user_id,
      plaid_item_id: item.id,
      authorized_at: authorizedAt,
      city: input.city ?? null,
      region: input.region ?? null,
      country: input.country ?? null,
      payment_channel: input.paymentChannel ?? null,
      merchant_website: input.merchantWebsite ?? null,
    });
  if (contextError) throw contextError;
  await plaid.sandboxTransactionsCreate({
    access_token: accessToken,
    transactions: [
      {
        amount: input.amount,
        date_posted: today,
        date_transacted: today,
        description: `${input.merchant} ${marker}`,
        iso_currency_code: input.currency,
      },
    ],
  });
  try {
    await plaid.sandboxItemFireWebhook({
      access_token: accessToken,
      webhook_code:
        SandboxItemFireWebhookRequestWebhookCodeEnum.SyncUpdatesAvailable,
      webhook_type: WebhookType.Transactions,
    });
  } catch {
    return "created_webhook_failed" as const;
  }
  return "accepted" as const;
}
