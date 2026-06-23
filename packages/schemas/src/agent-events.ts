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
