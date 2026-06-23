import { z } from "zod";

export const riskLevelSchema = z.enum(["low", "medium", "high", "critical"]);

export const riskAssessmentSchema = z.object({
  level: riskLevelSchema,
  score: z.number().min(0).max(100),
  reasons: z.array(z.string()).default([]),
  requiresUserConfirmation: z.boolean().default(false),
});

export type RiskAssessment = z.infer<typeof riskAssessmentSchema>;
