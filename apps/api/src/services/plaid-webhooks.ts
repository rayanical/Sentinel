import { randomUUID } from "node:crypto";
import type { Json, Tables, TablesUpdate } from "@sentinel/db";
import { createSupabaseServiceClient } from "../lib/supabase";
import { toJson, writeAuditLog } from "./plaid-items";
import { PlaidSyncBusyError, syncPlaidItem } from "./plaid-transaction-sync";

const EVENT_LEASE_SECONDS = 120;
const STALE_EVENT_SECONDS = 180;

type SupabaseServiceClient = ReturnType<typeof createSupabaseServiceClient>;
type PlaidWebhookEvent = Tables<"plaid_webhook_events">;

export type PlaidWebhookPayload = {
  error?: unknown;
  item_id?: string;
  webhook_code: string;
  webhook_type: string;
  [key: string]: unknown;
};

export async function persistPlaidWebhookEvent(input: {
  bodySha256: string;
  eventKey: string;
  payload: PlaidWebhookPayload;
  supabase?: SupabaseServiceClient;
}) {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const item = input.payload.item_id
    ? await findItemByExternalId(supabase, input.payload.item_id)
    : null;
  const { data, error } = await supabase
    .from("plaid_webhook_events")
    .insert({
      body_sha256: input.bodySha256,
      event_key: input.eventKey,
      external_item_id: input.payload.item_id ?? null,
      payload: toJson(input.payload),
      plaid_item_id: item?.id ?? null,
      webhook_code: input.payload.webhook_code,
      webhook_type: input.payload.webhook_type,
    })
    .select("id, status")
    .single();

  if (!error) {
    return { duplicate: false, event: data };
  }

  if (error.code !== "23505") {
    throw error;
  }

  const existing = await supabase
    .from("plaid_webhook_events")
    .select("id, status")
    .eq("event_key", input.eventKey)
    .single();

  if (existing.error) {
    throw existing.error;
  }

  return { duplicate: true, event: existing.data };
}

export async function processPlaidWebhookEvent(
  eventId: string,
  dependencies: { supabase?: SupabaseServiceClient } = {},
) {
  const supabase = dependencies.supabase ?? createSupabaseServiceClient();
  const lockToken = randomUUID();
  const event = await claimWebhookEvent(supabase, eventId, lockToken);

  if (!event) {
    return { eventId, status: "not_claimed" as const };
  }

  try {
    const item = await resolveEventItem(supabase, event);

    if (!item) {
      await finishWebhookEvent(supabase, event.id, lockToken, "ignored");
      return { eventId, status: "ignored" as const };
    }

    await supabase
      .from("plaid_items")
      .update({ last_webhook_at: new Date().toISOString() })
      .eq("id", item.id);

    if (
      event.webhook_type === "TRANSACTIONS" &&
      event.webhook_code === "SYNC_UPDATES_AVAILABLE"
    ) {
      const payload =
        event.payload &&
        typeof event.payload === "object" &&
        !Array.isArray(event.payload)
          ? event.payload
          : {};
      await syncPlaidItem(item.id, {
        incrementalWebhook: true,
        historicalUpdateComplete:
          typeof payload.historical_update_complete === "boolean"
            ? payload.historical_update_complete
            : undefined,
        supabase,
      });
    } else if (event.webhook_type === "ITEM") {
      await applyItemHealthEvent(supabase, item, event);
    }

    await writeAuditLog(supabase, {
      action: "plaid.webhook.processed",
      entity_id: event.id,
      entity_type: "plaid_webhook_event",
      metadata: toJson({
        itemId: item.id,
        webhookCode: event.webhook_code,
        webhookType: event.webhook_type,
      }),
      user_id: item.user_id,
    });
    await finishWebhookEvent(supabase, event.id, lockToken, "processed");

    return { eventId, status: "processed" as const };
  } catch (error) {
    const retryDelay =
      error instanceof PlaidSyncBusyError ? 15 : retrySeconds(event.attempts);
    await failWebhookEvent(supabase, event.id, lockToken, error, retryDelay);
    throw error;
  }
}

export async function drainPlaidWebhookEvents(
  input: { limit?: number; supabase?: SupabaseServiceClient } = {},
) {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("plaid_webhook_events")
    .select("id")
    .in("status", ["pending", "failed", "processing"])
    .lte("available_at", now)
    .order("created_at", { ascending: true })
    .limit(Math.min(Math.max(input.limit ?? 10, 1), 50));

  if (error) {
    throw error;
  }

  const results = [];

  for (const event of data) {
    try {
      results.push(await processPlaidWebhookEvent(event.id, { supabase }));
    } catch (processingError) {
      results.push({
        eventId: event.id,
        message:
          processingError instanceof Error
            ? processingError.message
            : "Unknown processing error",
        status: "failed" as const,
      });
    }
  }

  return results;
}

export async function retryUserPlaidWebhookEvent(input: {
  eventId: string;
  supabase?: SupabaseServiceClient;
  userId: string;
}) {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const { data: event, error } = await supabase
    .from("plaid_webhook_events")
    .select("id, plaid_item_id")
    .eq("id", input.eventId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!event?.plaid_item_id) {
    return null;
  }

  const { data: item, error: itemError } = await supabase
    .from("plaid_items")
    .select("id")
    .eq("id", event.plaid_item_id)
    .eq("user_id", input.userId)
    .maybeSingle();

  if (itemError) {
    throw itemError;
  }

  if (!item) {
    return null;
  }

  const reset = await supabase
    .from("plaid_webhook_events")
    .update({
      available_at: new Date().toISOString(),
      last_error: null,
      lock_token: null,
      locked_at: null,
      status: "pending",
    })
    .eq("id", event.id);

  if (reset.error) {
    throw reset.error;
  }

  return processPlaidWebhookEvent(event.id, { supabase });
}

async function claimWebhookEvent(
  supabase: SupabaseServiceClient,
  eventId: string,
  lockToken: string,
) {
  const { data: current, error } = await supabase
    .from("plaid_webhook_events")
    .select("*")
    .eq("id", eventId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (!current || !isClaimable(current)) {
    return null;
  }

  const now = new Date();
  const { data, error: claimError } = await supabase
    .from("plaid_webhook_events")
    .update({
      attempts: current.attempts + 1,
      available_at: new Date(
        now.getTime() + EVENT_LEASE_SECONDS * 1000,
      ).toISOString(),
      lock_token: lockToken,
      locked_at: now.toISOString(),
      status: "processing",
    })
    .eq("id", eventId)
    .eq("updated_at", current.updated_at)
    .select("*")
    .maybeSingle();

  if (claimError) {
    throw claimError;
  }

  return data;
}

function isClaimable(event: PlaidWebhookEvent) {
  if (
    (event.status === "pending" || event.status === "failed") &&
    new Date(event.available_at).getTime() <= Date.now()
  ) {
    return true;
  }

  return (
    event.status === "processing" &&
    event.locked_at !== null &&
    new Date(event.locked_at).getTime() <=
      Date.now() - STALE_EVENT_SECONDS * 1000
  );
}

async function resolveEventItem(
  supabase: SupabaseServiceClient,
  event: PlaidWebhookEvent,
) {
  if (event.plaid_item_id) {
    const result = await supabase
      .from("plaid_items")
      .select("id, user_id")
      .eq("id", event.plaid_item_id)
      .maybeSingle();

    if (result.error) {
      throw result.error;
    }

    return result.data;
  }

  if (!event.external_item_id) {
    return null;
  }

  const item = await findItemByExternalId(supabase, event.external_item_id);

  if (item) {
    const result = await supabase
      .from("plaid_webhook_events")
      .update({ plaid_item_id: item.id })
      .eq("id", event.id);

    if (result.error) {
      throw result.error;
    }
  }

  return item;
}

async function findItemByExternalId(
  supabase: SupabaseServiceClient,
  externalItemId: string,
) {
  const { data, error } = await supabase
    .from("plaid_items")
    .select("id, user_id")
    .eq("plaid_item_id", externalItemId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}

async function applyItemHealthEvent(
  supabase: SupabaseServiceClient,
  item: { id: string; user_id: string },
  event: PlaidWebhookEvent,
) {
  const payload = asObject(event.payload);
  const error = asObject(payload.error);
  const now = new Date().toISOString();
  const update: TablesUpdate<"plaid_items"> = {};

  switch (event.webhook_code) {
    case "ERROR": {
      const errorCode = asString(error.error_code) ?? "PLAID_ITEM_ERROR";

      update.item_error_at = now;
      update.item_error_code = errorCode;
      update.item_error_message =
        asString(error.display_message) ??
        asString(error.error_message) ??
        "Plaid reported an Item error.";
      update.needs_update = errorCode === "ITEM_LOGIN_REQUIRED";
      update.status = "error";
      break;
    }
    case "PENDING_DISCONNECT":
    case "PENDING_EXPIRATION":
    case "NEW_ACCOUNTS_AVAILABLE":
      update.item_error_at = now;
      update.item_error_code = event.webhook_code;
      update.item_error_message = itemHealthMessage(event.webhook_code);
      update.needs_update = true;
      break;
    case "USER_ACCOUNT_REVOKED":
    case "USER_PERMISSION_REVOKED":
      update.item_error_at = now;
      update.item_error_code = event.webhook_code;
      update.item_error_message = itemHealthMessage(event.webhook_code);
      update.needs_update = true;
      update.status = "revoked";
      break;
    case "LOGIN_REPAIRED":
      update.item_error_at = null;
      update.item_error_code = null;
      update.item_error_message = null;
      update.needs_update = false;
      update.status = "active";
      break;
    default:
      return;
  }

  const { error: updateError } = await supabase
    .from("plaid_items")
    .update(update)
    .eq("id", item.id);

  if (updateError) {
    throw updateError;
  }
}

async function finishWebhookEvent(
  supabase: SupabaseServiceClient,
  eventId: string,
  lockToken: string,
  status: "ignored" | "processed",
) {
  const { error } = await supabase
    .from("plaid_webhook_events")
    .update({
      last_error: null,
      lock_token: null,
      locked_at: null,
      processed_at: new Date().toISOString(),
      status,
    })
    .eq("id", eventId)
    .eq("lock_token", lockToken);

  if (error) {
    throw error;
  }
}

async function failWebhookEvent(
  supabase: SupabaseServiceClient,
  eventId: string,
  lockToken: string,
  error: unknown,
  retryDelaySeconds: number,
) {
  const message = error instanceof Error ? error.message : "Unknown error";
  const { error: updateError } = await supabase
    .from("plaid_webhook_events")
    .update({
      available_at: new Date(
        Date.now() + retryDelaySeconds * 1000,
      ).toISOString(),
      last_error: message.slice(0, 1000),
      lock_token: null,
      locked_at: null,
      status: "failed",
    })
    .eq("id", eventId)
    .eq("lock_token", lockToken);

  if (updateError) {
    console.error("Failed to record Plaid webhook failure", {
      eventId,
      updateError,
    });
  }
}

function retrySeconds(attempts: number) {
  return Math.min(300, 2 ** Math.min(attempts, 8));
}

function asObject(value: Json | unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function itemHealthMessage(code: string) {
  const messages: Record<string, string> = {
    NEW_ACCOUNTS_AVAILABLE: "New accounts are available to connect.",
    PENDING_DISCONNECT: "This bank connection needs to be refreshed soon.",
    PENDING_EXPIRATION: "This bank connection is nearing expiration.",
    USER_ACCOUNT_REVOKED: "Access to an account was revoked.",
    USER_PERMISSION_REVOKED: "Permission for this bank connection was revoked.",
  };

  return messages[code] ?? "This bank connection needs attention.";
}
