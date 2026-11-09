import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { parseServerEnv } from "@sentinel/config";
import type { Json } from "@sentinel/db";
import type { WalletTelemetryPayload } from "@sentinel/schemas";
import type { createSupabaseServiceClient } from "../lib/supabase";
import { reverseGeocode } from "./reverse-geocoding";
import { reconcileWalletEvent } from "./wallet-reconciliation";

type Supabase = ReturnType<typeof createSupabaseServiceClient>;
const MAX_EVENT_AGE_MS = 24 * 60 * 60 * 1_000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1_000;

export class WalletTelemetryError extends Error {
  constructor(
    public readonly kind: "invalid" | "not_found" | "unauthorized",
    message: string,
  ) {
    super(message);
  }
}

export function hashWalletSecret(secret: string) {
  return createHash("sha256").update(secret).digest("hex");
}

export function createWalletSecret() {
  return randomBytes(32).toString("base64url");
}

export function isWalletSecretValid(
  secret: string,
  installation: { secret_hash: string; demo_secret_hash?: string | null },
) {
  const env = parseServerEnv(process.env);
  const supplied = Buffer.from(hashWalletSecret(secret));
  const candidates = [
    installation.secret_hash,
    ...(env.DEMO_TRANSACTIONS_ENABLED &&
    env.PLAID_ENV === "sandbox" &&
    installation.demo_secret_hash
      ? [installation.demo_secret_hash]
      : []),
  ];
  return candidates.some((candidate) => {
    const stored = Buffer.from(candidate);
    return (
      stored.length === supplied.length && timingSafeEqual(stored, supplied)
    );
  });
}

export function isDemoWalletSecretValid(
  secret: string,
  installation: { demo_secret_hash?: string | null },
) {
  const env = parseServerEnv(process.env);
  if (
    !env.DEMO_TRANSACTIONS_ENABLED ||
    env.PLAID_ENV !== "sandbox" ||
    !installation.demo_secret_hash
  )
    return false;
  const supplied = Buffer.from(hashWalletSecret(secret));
  const stored = Buffer.from(installation.demo_secret_hash);
  return stored.length === supplied.length && timingSafeEqual(stored, supplied);
}

export function walletPublicConfig() {
  const env = parseServerEnv(process.env);
  return {
    baseUrl: (env.WALLET_TELEMETRY_PUBLIC_URL ?? env.SENTINEL_API_URL).replace(
      /\/$/,
      "",
    ),
    shortcutDownloadUrl: env.WALLET_SHORTCUT_DOWNLOAD_URL ?? null,
  };
}

export async function ingestWalletEvent(input: {
  idempotencyKey?: string;
  installationId: string;
  payload: WalletTelemetryPayload;
  secret: string;
  supabase: Supabase;
}) {
  const { data: installation, error } = await input.supabase
    .from("wallet_installations")
    .select("id, user_id, secret_hash, demo_secret_hash, enabled")
    .eq("id", input.installationId)
    .maybeSingle();
  if (error) throw error;
  if (!installation?.enabled)
    throw new WalletTelemetryError("not_found", "Installation unavailable");
  if (!isWalletSecretValid(input.secret, installation))
    throw new WalletTelemetryError(
      "unauthorized",
      "Invalid installation secret",
    );

  const normalized = normalizeWalletPayload(input.payload);
  const resolvedLocation =
    normalized.latitude != null && normalized.longitude != null
      ? await reverseGeocode(normalized.latitude, normalized.longitude).catch(
          () => null,
        )
      : null;
  const eventKey =
    input.idempotencyKey?.trim() ||
    input.payload.eventId?.trim() ||
    createHash("sha256")
      .update(
        JSON.stringify({
          amount: normalized.amount,
          card: normalized.card,
          merchant: normalized.merchant,
          occurredAt: normalized.occurredAt,
        }),
      )
      .digest("hex");

  const { data, error: insertError } = await input.supabase
    .from("wallet_events")
    .upsert(
      {
        amount: normalized.amount,
        card_label: normalized.card,
        city: resolvedLocation?.city ?? null,
        country: resolvedLocation?.country ?? null,
        currency: normalized.currency,
        device_locked: normalized.deviceLocked,
        event_key: eventKey,
        geocode_provider: resolvedLocation?.provider ?? null,
        geocoded_at: resolvedLocation ? new Date().toISOString() : null,
        installation_id: installation.id,
        latitude: normalized.latitude,
        longitude: normalized.longitude,
        merchant: normalized.merchant,
        neighborhood: resolvedLocation?.neighborhood ?? null,
        metadata: {
          sourceKeys: Object.keys(input.payload).sort(),
          ...(input.payload.simulatorOrigin === "sites" &&
          isDemoWalletSecretValid(input.secret, installation)
            ? { simulatorOrigin: "sites" }
            : {}),
        } as Json,
        network_ip: normalized.ip,
        network_ssid: normalized.ssid,
        occurred_at: normalized.occurredAt,
        place_label: resolvedLocation?.placeLabel ?? null,
        postal_code: resolvedLocation?.postalCode ?? null,
        region: resolvedLocation?.region ?? null,
        shortcut_version: normalized.shortcutVersion,
        user_id: installation.user_id,
      },
      { ignoreDuplicates: true, onConflict: "installation_id,event_key" },
    )
    .select("id")
    .maybeSingle();
  if (insertError) throw insertError;

  if (data) {
    await input.supabase
      .from("wallet_installations")
      .update({ last_event_at: new Date().toISOString() })
      .eq("id", installation.id);
  }
  if (data) {
    await reconcileWalletEvent(input.supabase, data.id);
  } else {
    // A previous attempt may have saved the event but failed during matching.
    const { data: existing, error } = await input.supabase
      .from("wallet_events")
      .select("id, match_status")
      .eq("installation_id", installation.id)
      .eq("event_key", eventKey)
      .single();
    if (error) throw error;
    if (existing.match_status === "unmatched")
      await reconcileWalletEvent(input.supabase, existing.id);
  }
  return { duplicate: !data, eventId: data?.id ?? null };
}

export function normalizeWalletPayload(payload: WalletTelemetryPayload) {
  const amountText = scalarText(payload.amount, ["amount", "value"]).replace(
    /[^0-9.-]/g,
    "",
  );
  const amount = Number(amountText);
  const occurredAt = new Date(scalarText(payload.timestamp, ["date", "value"]));
  const latitude = optionalNumber(payload.latitude);
  const longitude = optionalNumber(payload.longitude);
  if (!amountText || !Number.isFinite(amount) || amount < 0)
    throw new WalletTelemetryError("invalid", "Amount is invalid");
  if (Number.isNaN(occurredAt.getTime()))
    throw new WalletTelemetryError("invalid", "Timestamp is invalid");
  const eventAge = Date.now() - occurredAt.getTime();
  if (eventAge > MAX_EVENT_AGE_MS || eventAge < -MAX_FUTURE_SKEW_MS)
    throw new WalletTelemetryError(
      "invalid",
      "Timestamp is outside the accepted window",
    );
  if (latitude != null && (latitude < -90 || latitude > 90))
    throw new WalletTelemetryError("invalid", "Latitude is invalid");
  if (longitude != null && (longitude < -180 || longitude > 180))
    throw new WalletTelemetryError("invalid", "Longitude is invalid");

  return {
    amount,
    card: clean(scalarText(payload.card, ["name", "label", "value"])),
    currency: payload.currency ?? null,
    deviceLocked: optionalBoolean(payload.isLocked),
    ip: clean(scalarText(payload.ip, ["ip", "address", "value"])),
    latitude,
    longitude,
    merchant: clean(
      scalarText(payload.merchant, ["name", "merchant", "value"]),
    ),
    occurredAt: occurredAt.toISOString(),
    shortcutVersion: optionalInteger(payload.shortcutVersion),
    ssid: clean(
      scalarText(payload.ssid, [
        "SSID",
        "ssid",
        "networkName",
        "name",
        "value",
      ]),
    ),
  };
}

function clean(value: string | null | undefined) {
  const cleaned = value?.trim();
  return cleaned ? cleaned : null;
}

function optionalNumber(value: unknown) {
  if (value === undefined || value === "") return null;
  const parsed = Number(scalarText(value, ["value", "latitude", "longitude"]));
  return Number.isFinite(parsed) ? parsed : null;
}

function optionalInteger(value: unknown) {
  if (value === undefined || value === "") return null;
  const parsed = Number(scalarText(value, ["value"]));
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function optionalBoolean(value: unknown) {
  if (typeof value === "boolean") return value;
  const text = scalarText(value, ["value", "isLocked"]).toLowerCase();
  if (!text) return null;
  if (text === "true" || text === "1" || text === "yes") return true;
  if (text === "false" || text === "0" || text === "no") return false;
  return null;
}

function scalarText(value: unknown, preferredKeys: string[]) {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number")
    return String(value).trim();
  if (typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of preferredKeys) {
      const candidate = record[key];
      if (typeof candidate === "string" || typeof candidate === "number")
        return String(candidate).trim();
    }
  }
  return "";
}
