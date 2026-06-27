import { parseServerEnv } from "@sentinel/config";
import {
  Products,
  SandboxItemFireWebhookRequestWebhookCodeEnum,
  WebhookType,
} from "plaid";
import { respondToAgentMessage } from "../src/lib/agent-response";
import { createPlaidClient } from "../src/lib/plaid";
import { createSupabaseServiceClient } from "../src/lib/supabase";
import {
  exchangePlaidPublicToken,
  getPlaidAccessToken,
} from "../src/services/plaid-items";
import {
  PlaidSyncBusyError,
  syncPlaidItem,
} from "../src/services/plaid-transaction-sync";

const POLL_INTERVAL_MS = 2_000;
const TIMEOUT_MS = 120_000;

if (process.env.PLAID_SANDBOX_HARNESS !== "1") {
  throw new Error("Set PLAID_SANDBOX_HARNESS=1 to run the live Plaid harness.");
}

const env = parseServerEnv(process.env);

if (env.PLAID_ENV !== "sandbox") {
  throw new Error("The live Plaid harness only runs with PLAID_ENV=sandbox.");
}

if (!env.PLAID_WEBHOOK_URL) {
  throw new Error(
    "PLAID_WEBHOOK_URL is required for the live webhook round trip.",
  );
}

const plaid = createPlaidClient();
const supabase = createSupabaseServiceClient();
const suppliedUserId = process.env.PLAID_SANDBOX_HARNESS_USER_ID;
let createdUserId: string | null = null;
let accessToken: string | null = null;
let externalItemId: string | null = null;
let internalItemId: string | null = null;

try {
  const userId = suppliedUserId ?? (await createHarnessUser());

  if (!suppliedUserId) {
    createdUserId = userId;
  }

  const publicToken = await plaid.sandboxPublicTokenCreate({
    initial_products: [Products.Transactions],
    institution_id: "ins_109508",
    options: {
      override_password: "pass_good",
      override_username: "user_transactions_dynamic",
      webhook: env.PLAID_WEBHOOK_URL,
    },
  });
  const connection = await exchangePlaidPublicToken({
    institution: { id: "ins_109508", name: "Plaid Sandbox" },
    plaid,
    publicToken: publicToken.data.public_token,
    supabase,
    userId,
  });

  internalItemId = connection.itemId;
  externalItemId = connection.externalItemId;
  accessToken = await getPlaidAccessToken(supabase, connection.itemId);
  const item = await plaid.itemGet({ access_token: accessToken });

  if (item.data.item.webhook !== env.PLAID_WEBHOOK_URL) {
    throw new Error("Plaid Item does not contain the configured webhook URL.");
  }

  const initialPendingIds = await waitForInitialPendingTransactions(
    connection.itemId,
  );

  const refreshStartedAt = new Date().toISOString();
  await plaid.transactionsRefresh({ access_token: accessToken });
  const pendingTransitionObserved = await waitForRefreshSync({
    accessToken,
    initialPendingIds,
    itemId: connection.itemId,
    startedAt: refreshStartedAt,
  });

  const beforeReplay = await countItemTransactions(connection.itemId);
  await syncWhenAvailable(connection.itemId);
  const afterReplay = await countItemTransactions(connection.itemId);

  if (afterReplay !== beforeReplay) {
    throw new Error("Replaying sync created a duplicate transaction.");
  }

  const agentResponse = await respondToAgentMessage({
    messageText: "show my latest transactions",
    threadId: crypto.randomUUID(),
    userId,
  });

  if (!agentResponse.metadata.transactions?.length) {
    throw new Error(
      "The Telegram-facing responder did not read the Plaid charge.",
    );
  }

  console.log(
    JSON.stringify({
      accountCount: connection.accountCount,
      agentReadPlaidTransaction: true,
      dynamicTransactionsPersisted: beforeReplay,
      initialSyncCompleted: connection.initialSync !== null,
      manualReplayDeduplicated: true,
      ok: true,
      pendingTransitionObserved,
      publicTokenExchanged: true,
      webhookProcessed: true,
    }),
  );
} finally {
  if (accessToken) {
    await plaid
      .itemRemove({ access_token: accessToken })
      .catch(() => undefined);
  }

  if (internalItemId) {
    await supabase.from("plaid_items").delete().eq("id", internalItemId);
  }

  if (externalItemId) {
    await Bun.sleep(2_000);
    await supabase
      .from("plaid_webhook_events")
      .delete()
      .eq("external_item_id", externalItemId);
  }

  if (createdUserId) {
    await supabase.auth.admin.deleteUser(createdUserId).catch(() => undefined);
  }
}

async function createHarnessUser() {
  const id = crypto.randomUUID();
  const { data, error } = await supabase.auth.admin.createUser({
    email: `sentinel-plaid-harness-${id}@example.test`,
    email_confirm: true,
    password: `Harness-${crypto.randomUUID()}`,
  });

  if (error) {
    throw error;
  }

  return data.user.id;
}

async function waitForInitialPendingTransactions(itemId: string) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < TIMEOUT_MS) {
    try {
      await syncPlaidItem(itemId, { plaid, supabase });
    } catch (error) {
      if (!(error instanceof PlaidSyncBusyError)) {
        throw error;
      }
    }

    const { data, error } = await supabase
      .from("transactions")
      .select("plaid_transaction_id")
      .eq("plaid_item_id", itemId)
      .eq("pending", true)
      .is("removed_at", null);

    if (error) {
      throw error;
    }

    if (data.length > 0) {
      return data.map((transaction) => transaction.plaid_transaction_id);
    }

    await Bun.sleep(POLL_INTERVAL_MS);
  }

  throw new Error(
    "Timed out waiting for initial dynamic pending transactions.",
  );
}

async function waitForRefreshSync(input: {
  accessToken: string;
  initialPendingIds: string[];
  itemId: string;
  startedAt: string;
}) {
  const startedAt = Date.now();
  let nextManualWebhookAt = 0;
  let pendingTransitionObserved = false;
  let syncCompleted = false;
  let webhookProcessed = false;

  while (Date.now() - startedAt < TIMEOUT_MS) {
    nextManualWebhookAt = await fireSyncWebhookIfDue(
      input.accessToken,
      nextManualWebhookAt,
    );
    const [events, previousPending, currentTransactions, item] =
      await Promise.all([
        getProcessedSyncEvents(input.itemId, input.startedAt),
        supabase
          .from("transactions")
          .select("plaid_transaction_id, pending, removed_at")
          .in("plaid_transaction_id", input.initialPendingIds),
        supabase
          .from("transactions")
          .select("metadata, pending, removed_at")
          .eq("plaid_item_id", input.itemId),
        supabase
          .from("plaid_items")
          .select("transactions_last_synced_at")
          .eq("id", input.itemId)
          .single(),
      ]);

    if (previousPending.error) {
      throw previousPending.error;
    }
    if (currentTransactions.error) {
      throw currentTransactions.error;
    }
    if (item.error) {
      throw item.error;
    }

    webhookProcessed = events.length > 0;
    syncCompleted =
      item.data.transactions_last_synced_at !== null &&
      item.data.transactions_last_synced_at >= input.startedAt;
    pendingTransitionObserved = input.initialPendingIds.some(
      (pendingId) =>
        previousPending.data.some(
          (transaction) =>
            transaction.plaid_transaction_id === pendingId &&
            (!transaction.pending || transaction.removed_at !== null),
        ) ||
        currentTransactions.data.some(
          (transaction) =>
            !transaction.pending &&
            transaction.removed_at === null &&
            getPendingTransactionId(transaction.metadata) === pendingId,
        ),
    );

    if (webhookProcessed && syncCompleted) {
      return pendingTransitionObserved;
    }

    await Bun.sleep(POLL_INTERVAL_MS);
  }

  throw await webhookTimeoutError(input.itemId, {
    phase: "refresh_sync",
    syncCompleted,
    webhookProcessed,
  });
}

async function countItemTransactions(itemId: string) {
  const { count, error } = await supabase
    .from("transactions")
    .select("id", { count: "exact", head: true })
    .eq("plaid_item_id", itemId);

  if (error) {
    throw error;
  }

  if (!count) {
    throw new Error("Plaid did not persist any dynamic transactions.");
  }

  return count;
}

async function syncWhenAvailable(itemId: string) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < TIMEOUT_MS) {
    try {
      return await syncPlaidItem(itemId, { plaid, supabase });
    } catch (error) {
      if (!(error instanceof PlaidSyncBusyError)) {
        throw error;
      }
    }

    await Bun.sleep(POLL_INTERVAL_MS);
  }

  throw new Error("Timed out waiting to replay Plaid sync.");
}

async function getProcessedSyncEvents(itemId: string, startedAt: string) {
  const { data, error } = await supabase
    .from("plaid_webhook_events")
    .select("id")
    .eq("plaid_item_id", itemId)
    .eq("webhook_code", "SYNC_UPDATES_AVAILABLE")
    .eq("status", "processed")
    .gte("created_at", startedAt);

  if (error) {
    throw error;
  }

  return data;
}

async function fireSyncWebhookIfDue(
  accessToken: string,
  nextManualWebhookAt: number,
) {
  if (Date.now() < nextManualWebhookAt) {
    return nextManualWebhookAt;
  }

  await plaid.sandboxItemFireWebhook({
    access_token: accessToken,
    webhook_code:
      SandboxItemFireWebhookRequestWebhookCodeEnum.SyncUpdatesAvailable,
    webhook_type: WebhookType.Transactions,
  });
  return Date.now() + 15_000;
}

async function webhookTimeoutError(
  itemId: string,
  diagnostics: Record<string, unknown>,
) {
  const { data, error } = await supabase
    .from("plaid_webhook_events")
    .select("status, webhook_code, last_error")
    .eq("plaid_item_id", itemId);

  if (error) {
    return error;
  }

  return new Error(
    `Timed out waiting for the signed webhook: ${JSON.stringify({
      ...diagnostics,
      events: data,
    })}`,
  );
}

function getPendingTransactionId(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const pendingTransactionId = Reflect.get(value, "pendingTransactionId");
  return typeof pendingTransactionId === "string" ? pendingTransactionId : null;
}
