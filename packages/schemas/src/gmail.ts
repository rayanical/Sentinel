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
