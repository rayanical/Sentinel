import { z } from "zod";

const boundedText = (max: number) => z.string().trim().min(1).max(max);
const investigationSources = [
  "transaction",
  "gmail",
  "calendar",
  "web",
] as const;

export const investigationAssessmentSchema = z.enum([
  "likely_explained",
  "needs_user_confirmation",
  "concerning",
  "insufficient_evidence",
]);

export const investigationConfidenceSchema = z.enum(["low", "medium", "high"]);

const sourceCoverageSchema = z
  .array(
    z
      .object({
        source: z.enum(investigationSources),
        status: z.enum(["queried", "unavailable", "not_relevant"]),
        rationale: boundedText(300),
      })
      .strict(),
  )
  .length(investigationSources.length)
  .superRefine((coverage, context) => {
    for (const source of investigationSources) {
      if (coverage.filter((item) => item.source === source).length !== 1) {
        context.addIssue({
          code: "custom",
          message: `Source coverage must contain ${source} exactly once`,
        });
      }
    }
  });

export const investigationResultSchema = z
  .object({
    assessment: investigationAssessmentSchema,
    confidence: investigationConfidenceSchema,
    evidence: z
      .array(
        z
          .object({
            source: z.enum(investigationSources),
            signal: z.enum(["reassuring", "concerning", "inconclusive"]),
            strength: z.enum(["weak", "moderate", "strong"]),
            fact: boundedText(500),
            rationale: boundedText(500),
            sourceReference: boundedText(240).optional(),
          })
          .strict(),
      )
      .max(30),
    sourceCoverage: sourceCoverageSchema,
    contradictions: z.array(boundedText(500)).max(20),
    missingEvidence: z.array(boundedText(500)).max(20),
    summary: boundedText(1_500),
    recommendedNextStep: boundedText(750),
  })
  .strict();

export const investigationTransactionSchema = z
  .object({
    id: z.uuid(),
    account: z.object({
      id: z.uuid(),
      name: z.string(),
      mask: z.string().nullable(),
    }),
    merchant: z.string().nullable(),
    name: z.string(),
    plaidAmount: z.number().finite(),
    amount: z.number().finite().nonnegative(),
    direction: z.enum(["inflow", "outflow"]),
    currency: z.string().nullable(),
    date: z.iso.date(),
    datetime: z.string().datetime().nullable(),
    pending: z.boolean(),
    category: z.array(z.string()),
    paymentChannel: z.string().nullable(),
    location: z
      .object({
        city: z.string().optional(),
        region: z.string().optional(),
        country: z.string().optional(),
      })
      .optional(),
  })
  .strict();

export const startInvestigationInputSchema = z
  .object({
    transactionId: z.uuid(),
    progressMessage: boundedText(160),
  })
  .strict();
export const startInvestigationOutputSchema = z
  .object({
    investigationId: z.uuid(),
    status: z.literal("running"),
    transaction: investigationTransactionSchema,
    previousAssessment: z
      .object({
        investigationId: z.uuid(),
        assessment: investigationAssessmentSchema,
        confidence: investigationConfidenceSchema,
        summary: boundedText(1_500),
      })
      .nullable(),
    evidenceRequirements: z.object({ calendar: z.boolean() }).strict(),
  })
  .strict();

export const completeInvestigationInputSchema = z
  .object({ investigationId: z.uuid(), result: investigationResultSchema })
  .strict();
export const completeInvestigationOutputSchema = z
  .object({
    investigationId: z.uuid(),
    status: z.enum(["completed", "needs_user"]),
    result: investigationResultSchema,
  })
  .strict();

export type InvestigationResult = z.infer<typeof investigationResultSchema>;
export type StartInvestigationInput = z.infer<
  typeof startInvestigationInputSchema
>;
export type CompleteInvestigationInput = z.infer<
  typeof completeInvestigationInputSchema
>;
