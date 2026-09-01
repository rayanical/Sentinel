import {
  walletInstallationProvisionSchema,
  walletInstallationStatusSchema,
  walletTelemetryPayloadSchema,
} from "@sentinel/schemas";
import { Hono } from "hono";
import { createSupabaseServiceClient } from "../lib/supabase";
import {
  createWalletSecret,
  hashWalletSecret,
  ingestWalletEvent,
  WalletTelemetryError,
  walletPublicConfig,
} from "../services/wallet-telemetry";
import type { ApiEnv } from "../types";

export const walletTelemetryApiRoutes = new Hono<ApiEnv>()
  .get("/", async (c) => {
    const supabase = createSupabaseServiceClient();
    const installation = await getInstallation(supabase, c.get("userId"));
    if (!installation)
      return c.json({
        installation: null,
        shortcutDownloadUrl: walletPublicConfig().shortcutDownloadUrl,
      });
    return c.json({
      installation: await installationStatus(supabase, installation),
    });
  })
  .post("/", async (c) => {
    const supabase = createSupabaseServiceClient();
    const userId = c.get("userId");
    const secret = createWalletSecret();
    const { data, error } = await supabase
      .from("wallet_installations")
      .upsert(
        {
          enabled: true,
          secret_hash: hashWalletSecret(secret),
          user_id: userId,
        },
        { onConflict: "user_id" },
      )
      .select("id, user_id, enabled, last_event_at")
      .single();
    if (error) throw error;
    const config = walletPublicConfig();
    const status = await installationStatus(supabase, data);
    await audit(supabase, userId, "wallet.installation.provisioned", {
      rotated: true,
    });
    return c.json(
      walletInstallationProvisionSchema.parse({
        ...status,
        endpoint: `${config.baseUrl}/webhooks/wallet/${data.id}`,
        secret,
      }),
      201,
    );
  });

export const walletTelemetryWebhookRoutes = new Hono<ApiEnv>().post(
  "/:installationId",
  async (c) => {
    const authorization = c.req.header("authorization");
    const secret = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!secret) return c.json({ error: "missing_installation_secret" }, 401);
    const parsed = walletTelemetryPayloadSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success)
      return c.json(
        {
          details: parsed.error.issues.map((issue) => ({
            field: issue.path.join(".") || "body",
            message: issue.message,
          })),
          error: "invalid_wallet_event",
        },
        400,
      );
    const supabase = createSupabaseServiceClient();
    try {
      const result = await ingestWalletEvent({
        idempotencyKey: c.req.header("idempotency-key"),
        installationId: c.req.param("installationId"),
        payload: parsed.data,
        secret,
        supabase,
      });
      return c.json({ ok: true, ...result }, result.duplicate ? 200 : 202);
    } catch (error) {
      if (error instanceof WalletTelemetryError) {
        const status =
          error.kind === "invalid"
            ? 400
            : error.kind === "unauthorized"
              ? 401
              : 404;
        return c.json({ error: `wallet_${error.kind}` }, status);
      }
      throw error;
    }
  },
);

async function getInstallation(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
) {
  const { data, error } = await supabase
    .from("wallet_installations")
    .select("id, user_id, enabled, last_event_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function installationStatus(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  installation: { enabled: boolean; id: string; user_id: string },
) {
  const { data: event, error } = await supabase
    .from("wallet_events")
    .select(
      "amount, card_label, currency, merchant, match_confidence, match_status, occurred_at, place_label, received_at",
    )
    .eq("user_id", installation.user_id)
    .order("received_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return walletInstallationStatusSchema.parse({
    enabled: installation.enabled,
    id: installation.id,
    latestEvent: event
      ? {
          amount: Number(event.amount),
          card: event.card_label,
          currency: event.currency,
          merchant: event.merchant,
          matchConfidence: event.match_confidence,
          matchStatus: event.match_status,
          occurredAt: event.occurred_at,
          placeLabel: event.place_label,
          receivedAt: event.received_at,
        }
      : null,
    shortcutDownloadUrl: walletPublicConfig().shortcutDownloadUrl,
  });
}

async function audit(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  action: string,
  metadata: Record<string, unknown>,
) {
  const { error } = await supabase.from("audit_logs").insert({
    action,
    entity_type: "wallet_installation",
    metadata: metadata as never,
    user_id: userId,
  });
  if (error) throw error;
}
