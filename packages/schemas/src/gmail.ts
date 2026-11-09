import { z } from "zod";

export const connectGmailInputSchema = z.object({}).strict();

export const connectGmailOutputSchema = z.object({
  provider: z.literal("gmail"),
  status: z.enum(["connection_required", "connected", "not_configured"]),
  connectUrl: z.url().optional(),
});

export const searchGmailInputSchema = z
  .object({
    query: z.string().trim().min(1).max(500),
    maxResults: z.number().int().min(1).max(10).default(5),
    includeSpamTrash: z.boolean().default(false),
  })
  .strict();

export const gmailAttachmentSchema = z.object({
  filename: z.string(),
  mimeType: z.string().optional(),
  size: z.number().int().nonnegative().optional(),
});

export const gmailMessageSchema = z.object({
  messageId: z.string(),
  threadId: z.string().optional(),
  subject: z.string().optional(),
  from: z.string().optional(),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  date: z.string().optional(),
  headerDate: z.string().optional(),
  labels: z.array(z.string()),
  body: z.string(),
  attachments: z.array(gmailAttachmentSchema),
});

export const searchGmailOutputSchema = z.object({
  provider: z.literal("gmail"),
  status: z.enum(["ok", "not_connected"]),
  messages: z.array(gmailMessageSchema).max(10),
});

export type SearchGmailInput = z.input<typeof searchGmailInputSchema>;
export type GmailMessage = z.infer<typeof gmailMessageSchema>;

const userOrGmailRecipientSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user_provided"), email: z.email() }).strict(),
  z
    .object({
      kind: z.literal("gmail_evidence"),
      messageId: z.string().trim().min(1).max(200),
      email: z.email(),
    })
    .strict(),
]);

const draftInputBaseSchema = z.object({
  investigationId: z.uuid(),
  purpose: z.enum(["refund_request", "bank_dispute"]),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(12_000),
});

export const createGmailDraftInputSchema = draftInputBaseSchema
  .extend({
    recipient: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("user_provided"), email: z.email() }).strict(),
      z
        .object({
          kind: z.literal("gmail_evidence"),
          messageId: z.string().trim().min(1).max(200),
          email: z.email(),
        })
        .strict(),
      z
        .object({
          kind: z.literal("research_evidence"),
          evidenceToken: z.string().trim().min(1).max(4_096),
        })
        .strict(),
    ]),
  })
  .strict();

export const resolvedGmailDraftInputSchema = draftInputBaseSchema
  .extend({ recipient: userOrGmailRecipientSchema })
  .strict();
export const createGmailDraftOutputSchema = z.discriminatedUnion("status", [
  z
    .object({
      provider: z.literal("gmail"),
      status: z.literal("created"),
      draftId: z.string().min(1),
      approvalId: z.uuid().optional(),
    })
    .strict(),
  z
    .object({
      provider: z.literal("gmail"),
      status: z.enum([
        "not_connected",
        "not_configured",
        "authorization_required",
        "unknown",
      ]),
    })
    .strict(),
]);
export type CreateGmailDraftInput = z.infer<typeof createGmailDraftInputSchema>;
export type ResolvedGmailDraftInput = z.infer<
  typeof resolvedGmailDraftInputSchema
>;
