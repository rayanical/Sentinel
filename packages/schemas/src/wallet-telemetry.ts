import { z } from "zod";

export const walletTelemetryPayloadSchema = z
  .object({
    amount: z.unknown().refine((value) => value != null, "Amount is required"),
    card: z.unknown().optional().nullable(),
    currency: z.string().trim().length(3).toUpperCase().optional(),
    eventId: z.string().trim().min(1).max(128).optional(),
    ip: z.unknown().optional().nullable(),
    isLocked: z.unknown().optional(),
    latitude: z.unknown().optional(),
    longitude: z.unknown().optional(),
    merchant: z.unknown().optional().nullable(),
    simulatorOrigin: z.literal("sites").optional(),
    shortcutVersion: z
      .union([z.number().int().positive(), z.string()])
      .optional(),
    ssid: z.unknown().optional().nullable(),
    timestamp: z
      .unknown()
      .refine((value) => value != null, "Timestamp is required"),
  })
  .passthrough();

export const walletInstallationStatusSchema = z.object({
  enabled: z.boolean(),
  id: z.uuid(),
  latestEvent: z
    .object({
      amount: z.number(),
      card: z.string().nullable(),
      currency: z.string().nullable(),
      merchant: z.string().nullable(),
      matchConfidence: z.enum(["low", "medium", "high"]).nullable(),
      matchStatus: z.enum([
        "unmatched",
        "provisional",
        "matched",
        "ambiguous",
        "expired",
      ]),
      occurredAt: z.string(),
      placeLabel: z.string().nullable(),
      receivedAt: z.string(),
    })
    .nullable(),
  shortcutDownloadUrl: z.url().nullable(),
});

export const walletInstallationProvisionSchema =
  walletInstallationStatusSchema.extend({
    endpoint: z.url(),
    secret: z.string().min(32),
  });

export type WalletTelemetryPayload = z.infer<
  typeof walletTelemetryPayloadSchema
>;

export const walletEvidenceSchema = z.object({
  hasTrustedMatch: z.boolean(),
  transactionTime: z
    .object({
      value: z.string(),
      basis: z.enum(["authorized", "posted"]),
    })
    .nullable(),
  observations: z.array(
    z.object({
      eventId: z.string(),
      relation: z.enum(["trusted_match", "possible_match", "nearby"]),
      occurredAt: z.string(),
      city: z.string().nullable(),
      region: z.string().nullable(),
      country: z.string().nullable(),
      matchStatus: z.enum([
        "unmatched",
        "provisional",
        "matched",
        "ambiguous",
        "expired",
      ]),
      matchConfidence: z.enum(["low", "medium", "high"]).nullable(),
    }),
  ),
});

export type WalletEvidence = z.infer<typeof walletEvidenceSchema>;
