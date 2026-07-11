import { z } from "zod";

export const telegramChatSchema = z.object({
  id: z.number(),
  type: z.string(),
  username: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
});

export const telegramUserSchema = z.object({
  id: z.number(),
  is_bot: z.boolean().optional(),
  username: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
});

export const telegramMessageSchema = z.object({
  message_id: z.number(),
  date: z.number(),
  text: z.string().optional(),
  chat: telegramChatSchema,
  from: telegramUserSchema.optional(),
});

export const telegramUpdateSchema = z.object({
  update_id: z.number(),
  message: telegramMessageSchema.optional(),
  edited_message: telegramMessageSchema.optional(),
});

export const telegramLinkStatusSchema = z.object({
  connected: z.boolean(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  linkedAt: z.string().nullable(),
  username: z.string().nullable(),
});

export type TelegramUpdate = z.infer<typeof telegramUpdateSchema>;
