import { z } from "zod";

export const agentEventSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  type: z.enum([
    "transaction.flagged",
    "charge.explained",
    "merchant.investigated",
    "subscription.reviewed",
  ]),
  payload: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.string().datetime(),
});

export type AgentEvent = z.infer<typeof agentEventSchema>;

export const agentRespondRequestSchema = z.object({
  messageText: z.string().min(1).max(4000),
  threadId: z.string().min(1).optional(),
  userId: z.string().min(1),
});

export const agentResponseIntentSchema = z.enum([
  "latest_transactions",
  "biggest_transaction",
  "fallback",
]);

export const agentResponseTransactionSchema = z.object({
  amount: z.number(),
  currencyCode: z.string().nullable(),
  date: z.string(),
  datetime: z.string().nullable(),
  id: z.string(),
  label: z.string(),
  pending: z.boolean(),
});

export const agentRespondResponseSchema = z.object({
  metadata: z
    .object({
      intent: agentResponseIntentSchema,
      queryLimit: z.number().int().positive().optional(),
      selectedTransaction: agentResponseTransactionSchema.optional(),
      threadId: z.string().optional(),
      transactionCount: z.number().int().nonnegative().optional(),
      transactions: z.array(agentResponseTransactionSchema).optional(),
    })
    .optional(),
  reply: z.string(),
});

export type AgentRespondRequest = z.infer<typeof agentRespondRequestSchema>;
export type AgentRespondResponse = z.infer<typeof agentRespondResponseSchema>;
export type AgentResponseIntent = z.infer<typeof agentResponseIntentSchema>;
export type AgentResponseTransaction = z.infer<
  typeof agentResponseTransactionSchema
>;
