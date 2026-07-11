import { parseServerEnv } from "@sentinel/config";
import {
  SandboxItemFireWebhookRequestWebhookCodeEnum,
  WebhookType,
} from "plaid";
import { createPlaidClient } from "../src/lib/plaid";
import { createSupabaseServiceClient } from "../src/lib/supabase";
import { getPlaidAccessToken } from "../src/services/plaid-items";

const env = parseServerEnv(process.env);
if (process.env.PLAID_SANDBOX_PROACTIVE_HARNESS !== "1") {
  throw new Error("Set PLAID_SANDBOX_PROACTIVE_HARNESS=1 to run this harness.");
}
if (env.PLAID_ENV !== "sandbox") {
  throw new Error("Proactive transaction creation is Sandbox-only.");
}
if (!env.PROACTIVE_INVESTIGATIONS_ENABLED) {
  throw new Error("PROACTIVE_INVESTIGATIONS_ENABLED must be true.");
}

const supabase = createSupabaseServiceClient();
const plaid = createPlaidClient();
const requestedUserId = process.env.PLAID_SANDBOX_HARNESS_USER_ID;
const itemQuery = supabase
  .from("plaid_items")
  .select("id, user_id, sync_cursor")
  .not("sync_cursor", "is", null)
  .order("transactions_last_synced_at", { ascending: false })
  .limit(1);
const { data: item, error: itemError } = requestedUserId
  ? await itemQuery.eq("user_id", requestedUserId).maybeSingle()
  : await itemQuery.maybeSingle();
if (itemError || !item) {
  throw itemError ?? new Error("No initialized Sandbox Item was found.");
}

const accessToken = await getPlaidAccessToken(supabase, item.id);
const marker = `Sentinel Proactive Test ${Date.now()}`;
const today = new Date().toISOString().slice(0, 10);
await plaid.sandboxTransactionsCreate({
  access_token: accessToken,
  transactions: [
    {
      amount: 42.17,
      date_posted: today,
      date_transacted: today,
      description: marker,
      iso_currency_code: "USD",
    },
  ],
});
await plaid.sandboxItemFireWebhook({
  access_token: accessToken,
  webhook_code:
    SandboxItemFireWebhookRequestWebhookCodeEnum.SyncUpdatesAvailable,
  webhook_type: WebhookType.Transactions,
});

const deadline = Date.now() + 5 * 60_000;
let transactionId: string | null = null;
while (Date.now() < deadline) {
  const { data: transaction } = await supabase
    .from("transactions")
    .select("id")
    .eq("user_id", item.user_id)
    .eq("plaid_item_id", item.id)
    .eq("name", marker)
    .maybeSingle();
  transactionId = transaction?.id ?? transactionId;

  if (transactionId) {
    const { data: job, error } = await supabase
      .from("proactive_investigation_jobs")
      .select(
        "id, status, attempts, failure_code, investigation_id, delivered_at",
      )
      .eq("transaction_id", transactionId)
      .maybeSingle();
    if (error) throw error;
    console.log(
      JSON.stringify({
        attempts: job?.attempts ?? 0,
        delivered: Boolean(job?.delivered_at),
        failureCode: job?.failure_code ?? null,
        jobId: job?.id ?? null,
        marker,
        stage: job?.status ?? "transaction_synced",
      }),
    );
    if (job?.status === "completed") process.exit(0);
    if (job?.status === "failed" && job.attempts >= 3) process.exit(1);
  } else {
    console.log(JSON.stringify({ marker, stage: "waiting_for_webhook_sync" }));
  }

  await Bun.sleep(3_000);
}
throw new Error("Timed out waiting for proactive investigation delivery.");
