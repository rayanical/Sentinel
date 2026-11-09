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

export const transactionDatePresetSchema = z.enum([
  "today",
  "yesterday",
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "last_30_days",
  "this_year",
]);

const explicitDateRangeSchema = z
  .object({
    preset: z.never().optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .refine((value) => value.from || value.to, "Provide from or to");

export const transactionDateRangeSchema = z.union([
  z.object({
    preset: transactionDatePresetSchema,
    from: z.never().optional(),
    to: z.never().optional(),
  }),
  explicitDateRangeSchema,
]);

export const transactionQuerySchema = z
  .object({
    filters: z
      .object({
        accountIds: z.array(z.uuid()).max(20).optional(),
        dateRange: transactionDateRangeSchema.optional(),
        merchant: z.string().trim().min(1).max(100).optional(),
        categories: z
          .array(z.string().trim().min(1).max(80))
          .max(20)
          .optional(),
        paymentChannels: z
          .array(z.string().trim().min(1).max(40))
          .max(10)
          .optional(),
        pending: z.boolean().optional(),
        direction: z.enum(["inflow", "outflow"]).optional(),
        amount: z
          .object({
            minimum: z.number().finite().nonnegative().optional(),
            maximum: z.number().finite().nonnegative().optional(),
          })
          .refine(
            (value) =>
              value.minimum === undefined ||
              value.maximum === undefined ||
              value.minimum <= value.maximum,
            "Minimum amount cannot exceed maximum amount",
          )
          .optional(),
      })
      .default({}),
    operation: z.enum(["list", "aggregate", "cash_flow"]),
    aggregate: z
      .object({
        metrics: z
          .array(z.enum(["total", "count", "average", "minimum", "maximum"]))
          .min(1)
          .max(5),
        groupBy: z
          .enum(["merchant", "category", "account", "day", "week", "month"])
          .optional(),
        timeGrain: z.enum(["day", "week", "month"]).optional(),
        ratePer: z.enum(["day", "week", "month"]).optional(),
      })
      .optional(),
    sort: z
      .object({
        field: z.enum(["date", "amount"]),
        direction: z.enum(["ascending", "descending"]),
      })
      .optional(),
    limit: z.number().int().min(1).max(100).default(20),
    cursor: z.string().min(1).max(1000).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.operation === "aggregate" && !value.aggregate) {
      ctx.addIssue({
        code: "custom",
        message: "Aggregate options are required",
        path: ["aggregate"],
      });
    }
    if (value.operation === "list" && value.aggregate) {
      ctx.addIssue({
        code: "custom",
        message: "Aggregate options are only valid for aggregate queries",
        path: ["aggregate"],
      });
    }
    if (value.operation === "cash_flow" && value.aggregate) {
      ctx.addIssue({
        code: "custom",
        message: "Aggregate options are not valid for cash-flow queries",
        path: ["aggregate"],
      });
    }
    if (value.operation === "cash_flow" && value.filters.direction) {
      ctx.addIssue({
        code: "custom",
        message: "Cash-flow queries calculate both directions",
        path: ["filters", "direction"],
      });
    }
    if (value.operation === "cash_flow" && value.sort) {
      ctx.addIssue({
        code: "custom",
        message: "Sorting is not valid for cash-flow queries",
        path: ["sort"],
      });
    }
    if (value.operation === "cash_flow" && value.cursor) {
      ctx.addIssue({
        code: "custom",
        message: "Cursors are not valid for cash-flow queries",
        path: ["cursor"],
      });
    }
    if (value.operation === "aggregate" && value.cursor) {
      ctx.addIssue({
        code: "custom",
        message: "Cursors are only valid for list queries",
        path: ["cursor"],
      });
    }
    if (value.aggregate?.groupBy && value.aggregate.timeGrain) {
      ctx.addIssue({
        code: "custom",
        message: "Use either groupBy or timeGrain, not both",
        path: ["aggregate", "timeGrain"],
      });
    }
    if (value.aggregate?.ratePer) {
      if (!value.aggregate.metrics.includes("total")) {
        ctx.addIssue({
          code: "custom",
          message: "Rate normalization requires the total metric",
          path: ["aggregate", "ratePer"],
        });
      }
      if (value.aggregate.groupBy || value.aggregate.timeGrain) {
        ctx.addIssue({
          code: "custom",
          message: "Rate normalization cannot be combined with grouping",
          path: ["aggregate", "ratePer"],
        });
      }
    }
  });

const safeLocationSchema = z
  .object({
    city: z.string().optional(),
    region: z.string().optional(),
    country: z.string().optional(),
  })
  .optional();

const exactMoneySchema = z.string().regex(/^-?\d+(?:\.\d+)?$/);
const displayMoneySchema = z.string().regex(/^-?\d+\.\d{2}$/);

export const transactionQueryResultSchema = z.object({
  walletFilter: z
    .object({
      included: z.boolean(),
      unsupportedFilters: z.array(
        z.enum(["accountIds", "categories", "paymentChannels", "pending"]),
      ),
    })
    .optional(),
  coverage: z
    .object({
      status: z.enum([
        "loading",
        "outside_requested_history",
        "unknown",
        "within_requested_window_unverified",
        "no_accounts",
      ]),
      items: z.array(
        z.object({
          institution: z.string().nullable(),
          requestedFrom: z.iso.date().nullable(),
          historicalReady: z.boolean().nullable(),
          initialReady: z.boolean().nullable(),
          lastSyncedAt: z.string().nullable(),
          connectionStatus: z.string(),
        }),
      ),
    })
    .optional(),
  summary: z.object({
    humanLabel: z.string(),
    dateRange: z.object({ from: z.iso.date(), to: z.iso.date() }).optional(),
    currency: z.string().nullable(),
  }),
  records: z
    .array(
      z.object({
        id: z.string(),
        account: z
          .object({
            id: z.string(),
            name: z.string(),
            mask: z.string().nullable(),
          })
          .nullable(),
        source: z.enum(["bank", "wallet"]).default("bank"),
        walletEvidence: z
          .object({
            eventId: z.uuid(),
            matchStatus: z.string(),
            occurredAt: z.iso.datetime(),
            city: z.string().nullable(),
            region: z.string().nullable(),
            country: z.string().nullable(),
          })
          .nullable()
          .optional(),
        merchant: z.string().nullable(),
        name: z.string(),
        amount: z.number().nonnegative(),
        direction: z.enum(["inflow", "outflow"]),
        currency: z.string().nullable(),
        date: z.iso.date(),
        datetime: z.string().datetime().nullable(),
        pending: z.boolean().nullable(),
        category: z.string().nullable(),
        paymentChannel: z.string().nullable(),
        location: safeLocationSchema,
      }),
    )
    .optional(),
  aggregates: z
    .array(
      z.object({
        account: z
          .object({
            id: z.string(),
            name: z.string(),
            mask: z.string().nullable(),
          })
          .nullable()
          .optional(),
        currency: z.string(),
        group: z.string().nullable(),
        total: z.number().optional(),
        count: z.number().int().nonnegative().optional(),
        average: z.number().optional(),
        minimum: z.number().optional(),
        maximum: z.number().optional(),
      }),
    )
    .optional(),
  cashFlow: z
    .array(
      z.object({
        currency: z.string(),
        spent: exactMoneySchema,
        received: exactMoneySchema,
        net: exactMoneySchema,
        grossMovement: exactMoneySchema,
        display: z.object({
          spent: displayMoneySchema,
          received: displayMoneySchema,
          net: displayMoneySchema,
          grossMovement: displayMoneySchema,
        }),
      }),
    )
    .max(20)
    .optional(),
  calculation: z
    .object({
      value: z.number().finite(),
      unit: z.string(),
      total: z.number().finite(),
      period: z.object({
        from: z.iso.date(),
        to: z.iso.date(),
        inclusiveDays: z.number().int().positive(),
        timezone: z.string(),
      }),
      definition: z.object({
        measure: z.literal("total"),
        direction: z.enum(["inflow", "outflow", "all"]),
        pendingIncluded: z.boolean(),
        currency: z.string(),
      }),
      formula: z.string(),
    })
    .optional(),
  page: z.object({
    returned: z.number().int().nonnegative(),
    hasMore: z.boolean(),
    nextCursor: z.string().optional(),
  }),
});

export type Transaction = z.infer<typeof transactionSchema>;
export type TransactionCreate = z.infer<typeof transactionCreateSchema>;
export type TransactionQuery = z.infer<typeof transactionQuerySchema>;
export type TransactionQueryResult = z.infer<
  typeof transactionQueryResultSchema
>;
