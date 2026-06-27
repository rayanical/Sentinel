import { z } from "zod";

export const plaidItemHealthSchema = z.object({
  id: z.string().uuid(),
  institutionId: z.string().nullable(),
  institutionName: z.string().nullable(),
  itemErrorAt: z.string().nullable(),
  itemErrorCode: z.string().nullable(),
  itemErrorMessage: z.string().nullable(),
  lastWebhookAt: z.string().nullable(),
  needsUpdate: z.boolean(),
  status: z.enum(["active", "error", "revoked"]),
  transactionsLastSyncedAt: z.string().nullable(),
});

export type PlaidItemHealth = z.infer<typeof plaidItemHealthSchema>;

export const plaidItemsResponseSchema = z.object({
  items: z.array(plaidItemHealthSchema),
  ok: z.literal(true),
});

export const plaidLinkTokenResponseSchema = z.object({
  expiration: z.string(),
  itemId: z.string().uuid().optional(),
  linkToken: z.string(),
  requestId: z.string(),
});

export const plaidSyncTotalsSchema = z.object({
  added: z.number().int().nonnegative(),
  items: z.number().int().nonnegative(),
  modified: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
});

export const plaidSyncResponseSchema = z.object({
  ok: z.literal(true),
  synced: plaidSyncTotalsSchema,
});
