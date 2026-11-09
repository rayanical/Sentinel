import { z } from "zod";
import { walletEvidenceSchema } from "./wallet-telemetry";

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
            source: z.enum([...investigationSources, "wallet"]),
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
        "Recorded authorization instant; use this for precise purchase-time comparisons.",
      ),
    pending: z.boolean(),
    category: z.array(z.string()),
    paymentChannel: z.string().nullable(),
    baselineTiming: z
      .enum(["after_connection", "same_day_uncertain"])
      .optional(),
    simulatedContext: z
      .literal(true)
      .optional()
      .describe(
        "Demo-only authorization time and location were supplied by the simulator, not Plaid.",
      ),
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
    progressMessage: boundedText(160).optional(),
    followUpOf: z.uuid().optional(),
    batchId: z.uuid().optional(),
  })
  .refine((input) => input.batchId || input.progressMessage, {
    message: "A batch ID or progress message is required",
  })
  .strict();
export const startInvestigationOutputSchema = z
  .object({
    investigationId: z.uuid(),
    status: z.enum(["running", "completed"]),
    transaction: investigationTransactionSchema,
    result: investigationResultSchema.nullable(),
    previousAssessment: z
      .object({
        investigationId: z.uuid(),
        assessment: investigationAssessmentSchema,
        confidence: investigationConfidenceSchema,
        summary: boundedText(1_500),
      })
      .nullable(),
    evidenceRequirements: z.object({ calendar: z.boolean() }).strict(),
    walletEvidence: walletEvidenceSchema.nullable().optional(),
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
    batch: z
      .object({
        id: z.uuid(),
        fingerprint: z.string().min(1).max(128),
        changeType: z.enum(["added", "meaningfully_modified"]),
      })
      .optional(),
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
    batchId: z.uuid().nullable(),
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

export const proactiveBatchDecisionSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("suppress"),
      rationale: boundedText(1_000),
    })
    .strict(),
  z
    .object({
      kind: z.literal("notify"),
      message: boundedText(3_500),
      investigationIds: z.array(z.uuid()).min(1).max(25),
      rationale: boundedText(1_000),
    })
    .strict(),
]);

export const MAX_PROACTIVE_BATCH_ITEMS = 1_000;

export const proactiveBatchTriageFindingSchema = z
  .object({
    assessment: z.enum(["likely_explained", "insufficient_evidence"]),
    confidence: investigationConfidenceSchema,
    evidence: z
      .array(
        z
          .object({
            source: z.enum([...investigationSources, "wallet"]),
            signal: z.enum(["reassuring", "concerning", "inconclusive"]),
            strength: z.enum(["weak", "moderate", "strong"]),
            fact: boundedText(500),
            rationale: boundedText(500),
            sourceReference: boundedText(240).optional(),
          })
          .strict(),
      )
      .max(8),
    missingEvidence: z.array(boundedText(400)).max(8),
    summary: boundedText(750),
  })
  .strict();

export const proactiveBatchItemContextSchema = z
  .object({
    transactionId: z.uuid(),
    changeType: z.enum(["added", "meaningfully_modified", "legacy"]),
    status: z.enum([
      "queued",
      "investigating",
      "triaged",
      "completed",
      "legacy",
    ]),
    transaction: investigationTransactionSchema,
    walletEvidence: walletEvidenceSchema.nullable().optional(),
    investigationId: z.uuid().nullable(),
    finding: z
      .union([proactiveBatchTriageFindingSchema, investigationResultSchema])
      .nullable(),
  })
  .strict();

export const proactiveBatchContextSchema = z
  .object({
    batchId: z.uuid(),
    items: z
      .array(proactiveBatchItemContextSchema)
      .max(MAX_PROACTIVE_BATCH_ITEMS),
  })
  .strict();

export const proactiveBatchContextInputSchema = z
  .object({ batchId: z.uuid() })
  .strict();

export const getProactiveBatchStatusInputSchema = z.object({}).strict();

export const recordBatchTriageInputSchema = z
  .object({
    batchId: z.uuid(),
    transactionId: z.uuid(),
    finding: proactiveBatchTriageFindingSchema,
  })
  .strict();
export const recordBatchTriageOutputSchema = z
  .object({ recorded: z.literal(true) })
  .strict();

export const completeProactiveBatchInputSchema = z
  .object({
    batchId: z.uuid(),
    decision: proactiveBatchDecisionSchema,
  })
  .strict();
export const completeProactiveBatchOutputSchema = z
  .object({
    batchId: z.uuid(),
    decision: proactiveBatchDecisionSchema,
  })
  .strict();

export const proactiveBatchStatusItemSchema = z
  .object({
    transactionId: z.uuid(),
    merchant: z.string().nullable(),
    name: z.string(),
    amount: z.number().nonnegative(),
    currency: z.string().nullable(),
    status: z.enum([
      "staging",
      "queued",
      "investigating",
      "triaged",
      "completed",
      "legacy",
    ]),
    assessment: investigationAssessmentSchema.nullable(),
    summary: z.string().max(1_500).nullable(),
  })
  .strict();

export const proactiveBatchStatusSchema = z
  .object({
    batchId: z.uuid(),
    createdAt: z.iso.datetime({ offset: true }),
    status: z.enum([
      "staging",
      "queued",
      "running",
      "failed",
      "awaiting_delivery",
      "completed",
      "superseded",
    ]),
    deliveryStatus: z.enum(["pending", "delivered", "suppressed"]),
    totalItems: z.number().int().nonnegative(),
    completedItems: z.number().int().nonnegative(),
    findings: z.array(proactiveBatchStatusItemSchema).max(10),
  })
  .strict();

export const getProactiveBatchStatusOutputSchema = z
  .object({ batches: z.array(proactiveBatchStatusSchema).max(5) })
  .strict();

export const proactiveBatchTelegramAlertSchema = z
  .object({
    chatId: z.number().int().positive(),
    batchId: z.uuid(),
    deliveryId: z.uuid(),
    deliveryKind: z.literal("proactive_batch"),
    message: boundedText(3_500),
    cases: z
      .array(
        z
          .object({
            investigationId: z.uuid(),
            transactionId: z.uuid(),
            transaction: investigationTransactionSchema,
            result: investigationResultSchema,
          })
          .strict(),
      )
      .min(1)
      .max(25),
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
export type ProactiveBatchDecision = z.infer<
  typeof proactiveBatchDecisionSchema
>;
export type ProactiveBatchItemContext = z.infer<
  typeof proactiveBatchItemContextSchema
>;
export type ProactiveBatchContext = z.infer<typeof proactiveBatchContextSchema>;
export type RecordBatchTriageInput = z.infer<
  typeof recordBatchTriageInputSchema
>;
export type ProactiveBatchTriageFinding = z.infer<
  typeof proactiveBatchTriageFindingSchema
>;
export type ProactiveBatchContextInput = z.infer<
  typeof proactiveBatchContextInputSchema
>;
export type CompleteProactiveBatchInput = z.infer<
  typeof completeProactiveBatchInputSchema
>;
export type ProactiveBatchStatus = z.infer<typeof proactiveBatchStatusSchema>;
export type FindInvestigationContextsInput = z.input<
  typeof findInvestigationContextsInputSchema
>;
