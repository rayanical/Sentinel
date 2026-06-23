import { z } from "zod";

export const telegramChatSchema = z.object({
  id: z.number(),
  type: z.string(),
  username: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
});

export const telegramMessageSchema = z.object({
  message_id: z.number(),
  date: z.number(),
  text: z.string().optional(),
  chat: telegramChatSchema,
  from: telegramChatSchema.optional(),
});

export const telegramUpdateSchema = z.object({
  update_id: z.number(),
  message: telegramMessageSchema.optional(),
  edited_message: telegramMessageSchema.optional(),
});

export type TelegramUpdate = z.infer<typeof telegramUpdateSchema>;
