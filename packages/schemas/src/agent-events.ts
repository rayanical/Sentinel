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
  eveSessionState: z
    .object({
      continuationToken: z.string().min(1).optional(),
      inbox: z.string().min(1).optional(),
      version: z.literal(1).optional(),
      sessionId: z.string().min(1).optional(),
      streamIndex: z.number().int().nonnegative(),
    })
    .optional(),
  messageText: z.string().min(1).max(4000),
});

export const agentRespondResponseSchema = z.object({
  eveSessionState: z.object({
    continuationToken: z.string().min(1).optional(),
    inbox: z.string().min(1).optional(),
    version: z.literal(1).optional(),
    sessionId: z.string().min(1).optional(),
    streamIndex: z.number().int().nonnegative(),
  }),
  reply: z.string(),
});

export type AgentRespondRequest = z.infer<typeof agentRespondRequestSchema>;
export type AgentRespondResponse = z.infer<typeof agentRespondResponseSchema>;
