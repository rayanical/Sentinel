import { z } from "zod";

export const transactionSchema = z.object({
  id: z.string().min(1),
  accountId: z.string().min(1),
  userId: z.string().min(1),
  merchantName: z.string().min(1),
  amount: z.number(),
  isoCurrencyCode: z.string().length(3).default("USD"),
  authorizedAt: z.string().datetime().optional(),
  postedAt: z.string().datetime().optional(),
  city: z.string().optional(),
  region: z.string().optional(),
  country: z.string().optional(),
});

export const transactionCreateSchema = transactionSchema.omit({ id: true });

export type Transaction = z.infer<typeof transactionSchema>;
export type TransactionCreate = z.infer<typeof transactionCreateSchema>;
