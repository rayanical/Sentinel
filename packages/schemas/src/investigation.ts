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
    postedDate: z.iso
      .date()
      .describe(
        "Plaid date: posting date for a posted transaction; provisional transaction date while pending.",
      ),
    postedDatetime: z.iso
      .datetime({ offset: true })
      .nullable()
      .describe(
        "Plaid datetime, separate from authorization; not a purchase-time anchor.",
      ),
    authorizedDate: z.iso
      .date()
      .nullable()
      .describe(
        "Date Plaid says the transaction was authorized; date-only timing cannot establish a precise location conflict.",
      ),
    authorizedDatetime: z.iso
      .datetime({ offset: true })
      .nullable()
      .describe(
        "Authorization instant when supplied by Plaid; use this for precise purchase-time comparisons.",
      ),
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
    followUpOf: z.uuid().optional(),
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

export const investigationReminderSchema = z
  .object({
    id: z.uuid(),
    dueAt: z.iso.datetime({ offset: true }),
    deliveredAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict();

const actionBase = z.object({
  id: z.uuid(),
  at: z.iso.datetime({ offset: true }),
  transactionId: z.uuid(),
});
export const investigationActionRecordSchema = z.discriminatedUnion("kind", [
  actionBase.extend({ kind: z.literal("recognized") }).strict(),
  actionBase.extend({ kind: z.literal("unrecognized") }).strict(),
  actionBase
    .extend({
      kind: z.literal("investigate_further"),
      followUpInvestigationId: z.uuid(),
    })
    .strict(),
  actionBase
    .extend({
      kind: z.literal("remind_later"),
      reminderId: z.uuid(),
      dueAt: z.iso.datetime({ offset: true }),
    })
    .strict(),
]);

export const investigationCaseStateSchema = z
  .object({
    transactionSnapshot: investigationTransactionSchema,
    actions: z.array(investigationActionRecordSchema).max(50).default([]),
    reminder: investigationReminderSchema.nullable().default(null),
    reopenedFrom: z.uuid().optional(),
  })
  .strict();

export const investigationMetadataSchema = z
  .object({
    evidenceRequirements: z.object({ calendar: z.boolean() }).optional(),
    case: investigationCaseStateSchema.optional(),
  })
  .passthrough();

export const investigationContextSchema = z
  .object({
    investigationId: z.uuid(),
    transactionId: z.uuid(),
    transaction: investigationTransactionSchema,
    snapshotSource: z.enum(["at_start", "current_transaction"]),
    triggerType: z.enum(["manual", "webhook"]),
    createdAt: z.iso.datetime({ offset: true }),
    completedAt: z.iso.datetime({ offset: true }).nullable(),
    alertDeliveredAt: z.iso.datetime({ offset: true }).nullable(),
    result: investigationResultSchema,
    actions: z.array(investigationActionRecordSchema).max(50),
    reminder: investigationReminderSchema.nullable(),
  })
  .strict();

export const findInvestigationContextsInputSchema = z
  .object({
    selector: z.discriminatedUnion("kind", [
      z
        .object({
          kind: z.literal("recent_alerts"),
          limit: z.number().int().min(1).max(10).default(5),
          before: z.iso.datetime({ offset: true }).optional(),
        })
        .strict(),
      z
        .object({
          kind: z.literal("recent"),
          limit: z.number().int().min(1).max(10).default(5),
          before: z.iso.datetime({ offset: true }).optional(),
        })
        .strict(),
      z
        .object({ kind: z.literal("investigation"), investigationId: z.uuid() })
        .strict(),
      z
        .object({
          kind: z.literal("transaction"),
          transactionId: z.uuid(),
          limit: z.number().int().min(1).max(10).default(5),
        })
        .strict(),
    ]),
  })
  .strict();
export const findInvestigationContextsOutputSchema = z
  .object({
    cases: z.array(investigationContextSchema).max(10),
    nextBefore: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict();

export const investigationActionInputSchema = z
  .object({
    investigationId: z.uuid(),
    action: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("recognized") }).strict(),
      z.object({ kind: z.literal("unrecognized") }).strict(),
      z
        .object({
          kind: z.literal("investigate_further"),
          progressMessage: boundedText(160),
        })
        .strict(),
      z
        .object({
          kind: z.literal("remind_later"),
          when: z.discriminatedUnion("kind", [
            z
              .object({
                kind: z.literal("after"),
                minutes: z.number().int().min(1).max(43_200),
              })
              .strict(),
            z
              .object({
                kind: z.literal("at"),
                datetime: z.iso.datetime({ offset: true }),
              })
              .strict(),
          ]),
        })
        .strict(),
    ]),
  })
  .strict();
export const investigationActionOutputSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("recorded"),
      context: investigationContextSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("reminder_scheduled"),
      context: investigationContextSchema,
      reminder: investigationReminderSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("investigation_started"),
      priorInvestigationId: z.uuid(),
      run: startInvestigationOutputSchema,
    })
    .strict(),
]);

export type InvestigationTransaction = z.infer<
  typeof investigationTransactionSchema
>;
export type InvestigationContext = z.infer<typeof investigationContextSchema>;
export type InvestigationActionRecord = z.infer<
  typeof investigationActionRecordSchema
>;
export type InvestigationCaseState = z.infer<
  typeof investigationCaseStateSchema
>;
export type InvestigationActionInput = z.infer<
  typeof investigationActionInputSchema
>;
export type FindInvestigationContextsInput = z.input<
  typeof findInvestigationContextsInputSchema
>;
