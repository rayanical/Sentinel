import { zValidator } from "@hono/zod-validator";
import { parseServerEnv } from "@sentinel/config";
import { Hono } from "hono";
import { CountryCode, Products } from "plaid";
import { z } from "zod";
import { createPlaidClient } from "../lib/plaid";
import { createSupabaseServiceClient } from "../lib/supabase";
import {
  confirmPlaidItemRecovery,
  disconnectPlaidItem,
  ensureProfile,
  exchangePlaidPublicToken,
  getPlaidAccessToken,
  getUserPlaidItem,
  getUserPlaidItems,
  toJson,
  writeAuditLog,
} from "../services/plaid-items";
import {
  PlaidSyncBusyError,
  syncPlaidItem,
} from "../services/plaid-transaction-sync";
import { retryUserPlaidWebhookEvent } from "../services/plaid-webhooks";
import { retryUserProactiveBatch } from "../services/proactive-investigations";
import type { ApiEnv } from "../types";

const exchangePublicTokenSchema = z.object({
  institution: z
    .object({
      id: z.string().min(1).optional(),
      name: z.string().min(1).optional(),
    })
    .optional(),
  publicToken: z.string().min(1),
});

const itemRequestSchema = z.object({ itemId: z.string().uuid() });
const syncRequestSchema = itemRequestSchema.partial().default({});
const eventIdSchema = z.string().uuid();

export const plaidRoutes = new Hono<ApiEnv>()
  .delete("/items/:itemId", async (c) => {
    const itemId = eventIdSchema.safeParse(c.req.param("itemId"));
    if (!itemId.success)
      return c.json({ error: "invalid_item_id", ok: false }, 400);
    const result = await disconnectPlaidItem({
      itemId: itemId.data,
      userId: c.get("userId"),
    });
    if (!result)
      return c.json({ error: "plaid_item_not_found", ok: false }, 404);
    return c.json({ ok: true, ...result });
  })
  .get("/items", async (c) => {
    const userId = c.get("userId");
    const supabase = createSupabaseServiceClient();
    const items = await getUserPlaidItems(supabase, userId);

    return c.json({
      items: items.map((item) => ({
        id: item.id,
        institutionId: item.institution_id,
        institutionName: item.institution_name,
        itemErrorAt: item.item_error_at,
        itemErrorCode: item.item_error_code,
        itemErrorMessage: item.item_error_message,
        lastWebhookAt: item.last_webhook_at,
        needsUpdate: item.needs_update,
        status: item.status,
        transactionsLastSyncedAt: item.transactions_last_synced_at,
      })),
      ok: true,
    });
  })
  .post("/link-token", async (c) => {
    const userId = c.get("userId");
    const plaid = createPlaidClient();
    const supabase = createSupabaseServiceClient();
    const webhook = getConfiguredWebhookUrl();

    await ensureProfile(supabase, userId);

    const response = await plaid.linkTokenCreate({
      client_name: "Sentinel",
      country_codes: [CountryCode.Us],
      language: "en",
      products: [Products.Transactions],
      user: { client_user_id: userId },
      ...(webhook ? { webhook } : {}),
    });

    await writeAuditLog(supabase, {
      action: "plaid.link_token.created",
      metadata: toJson({
        countryCodes: ["US"],
        products: ["transactions"],
        requestId: response.data.request_id,
        webhookConfigured: Boolean(webhook),
      }),
      user_id: userId,
    });

    return c.json({
      expiration: response.data.expiration,
      linkToken: response.data.link_token,
      requestId: response.data.request_id,
    });
  })
  .post(
    "/link-token/update",
    zValidator("json", itemRequestSchema),
    async (c) => {
      const userId = c.get("userId");
      const { itemId } = c.req.valid("json");
      const plaid = createPlaidClient();
      const supabase = createSupabaseServiceClient();
      const item = await getUserPlaidItem(supabase, { itemId, userId });

      if (!item) {
        return c.json({ error: "plaid_item_not_found", ok: false }, 404);
      }

      const accessToken = await getPlaidAccessToken(supabase, item.id);
      const response = await plaid.linkTokenCreate({
        access_token: accessToken,
        client_name: "Sentinel",
        country_codes: [CountryCode.Us],
        language: "en",
        update: { account_selection_enabled: true },
        user: { client_user_id: userId },
      });

      await writeAuditLog(supabase, {
        action: "plaid.update_link_token.created",
        entity_id: item.id,
        entity_type: "plaid_item",
        metadata: toJson({ requestId: response.data.request_id }),
        user_id: userId,
      });

      return c.json({
        expiration: response.data.expiration,
        itemId: item.id,
        linkToken: response.data.link_token,
        requestId: response.data.request_id,
      });
    },
  )
  .post(
    "/exchange-public-token",
    zValidator("json", exchangePublicTokenSchema),
    async (c) => {
      const userId = c.get("userId");
      const { institution, publicToken } = c.req.valid("json");
      const result = await exchangePlaidPublicToken({
        institution,
        publicToken,
        userId,
      });

      return c.json(
        {
          accountCount: result.accountCount,
          initialSync: result.initialSync,
          itemId: result.itemId,
          ok: true,
          plaidItemId: result.externalItemId,
          requestId: result.requestId,
        },
        201,
      );
    },
  )
  .post("/sync", async (c) => {
    const userId = c.get("userId");
    const body = await c.req.json().catch(() => ({}));
    const { itemId } = syncRequestSchema.parse(body);
    const supabase = createSupabaseServiceClient();
    const itemIds = await getSyncItemIds(supabase, userId, itemId);

    if (itemId && itemIds.length === 0) {
      return c.json({ error: "plaid_item_not_found", ok: false }, 404);
    }

    const totals = {
      added: 0,
      items: itemIds.length,
      modified: 0,
      removed: 0,
      skipped: 0,
    };

    for (const id of itemIds) {
      try {
        const result = await syncPlaidItem(id, { supabase });
        totals.added += result.added;
        totals.modified += result.modified;
        totals.removed += result.removed;
      } catch (error) {
        if (!(error instanceof PlaidSyncBusyError)) {
          throw error;
        }

        if (itemId) {
          return c.json({ error: "plaid_sync_in_progress", ok: false }, 409);
        }

        totals.skipped += 1;
      }
    }

    return c.json({ ok: true, synced: totals });
  })
  .post("/items/recover", zValidator("json", itemRequestSchema), async (c) => {
    const userId = c.get("userId");
    const { itemId } = c.req.valid("json");
    const result = await confirmPlaidItemRecovery({ itemId, userId });

    if (!result) {
      return c.json({ error: "plaid_item_not_found", ok: false }, 404);
    }

    return c.json({ ok: true, ...result });
  })
  .post("/webhook-events/:eventId/retry", async (c) => {
    const eventId = eventIdSchema.safeParse(c.req.param("eventId"));

    if (!eventId.success) {
      return c.json({ error: "invalid_event_id", ok: false }, 400);
    }

    const result = await retryUserPlaidWebhookEvent({
      eventId: eventId.data,
      userId: c.get("userId"),
    });

    if (!result) {
      return c.json({ error: "webhook_event_not_found", ok: false }, 404);
    }

    return c.json({ ok: true, result });
  })
  .post("/proactive-batches/:batchId/retry", async (c) => {
    const batchId = eventIdSchema.safeParse(c.req.param("batchId"));
    if (!batchId.success)
      return c.json({ error: "invalid_batch_id", ok: false }, 400);
    const result = await retryUserProactiveBatch({
      batchId: batchId.data,
      userId: c.get("userId"),
    });
    if (!result)
      return c.json({ error: "batch_not_retryable", ok: false }, 404);
    return c.json({ ok: true, result }, 202);
  });

function getConfiguredWebhookUrl() {
  const configured = parseServerEnv(process.env).PLAID_WEBHOOK_URL;

  if (!configured) {
    return undefined;
  }

  const url = new URL(configured);

  if (url.pathname !== "/webhooks/plaid" || url.search || url.hash) {
    throw new Error(
      "PLAID_WEBHOOK_URL must use the exact /webhooks/plaid path without query or fragment.",
    );
  }

  return url.toString();
}

async function getSyncItemIds(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  itemId?: string,
) {
  const query = supabase
    .from("plaid_items")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "active");
  const { data, error } = await (itemId ? query.eq("id", itemId) : query);

  if (error) {
    throw error;
  }

  return data.map((item) => item.id);
}
