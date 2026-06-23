import { z } from "zod";

export const userMemorySchema = z.object({
  key: z.string().min(1),
  value: z.string().min(1),
  source: z.enum(["user", "system", "agent"]),
  updatedAt: z.string().datetime().optional(),
});

export const userContextSchema = z.object({
  userId: z.string().min(1),
  homeCity: z.string().optional(),
  currentCity: z.string().optional(),
  travelMode: z.boolean().default(false),
  memory: z.array(userMemorySchema).default([]),
});

export type UserContext = z.infer<typeof userContextSchema>;
