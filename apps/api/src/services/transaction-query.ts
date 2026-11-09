import type { Database, Json } from "@sentinel/db";
import {
  type TransactionQuery,
  type TransactionQueryResult,
  transactionQueryResultSchema,
  transactionQuerySchema,
} from "@sentinel/schemas";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  formatDateInTimezone,
  getUserTimezone,
  shiftDate,
  startOfWeek,
} from "./user-timezone";

type ServiceClient = SupabaseClient<Database>;

interface ResolvedRange {
  from: string;
  to: string;
}

const rpcListRowSchema = z.object({
  accountId: z.string().nullable(),
  accountMask: z.string().nullable(),
  accountName: z.string().nullable(),
  source: z.enum(["bank", "wallet"]).default("bank"),
  walletEventId: z.string().nullable().optional(),
  walletMatchStatus: z.string().nullable().optional(),
  walletOccurredAt: z.iso.datetime({ offset: true }).nullable().optional(),
  walletCity: z.string().nullable().optional(),
  walletRegion: z.string().nullable().optional(),
  walletCountry: z.string().nullable().optional(),
  amount: z.coerce.number().nonnegative(),
  category: z.string().nullable(),
  city: z.string().nullable(),
  country: z.string().nullable(),
  currency: z.string(),
  date: z.iso.date(),
  datetime: z.iso.datetime({ offset: true }).nullable(),
  direction: z.enum(["inflow", "outflow"]),
  id: z.string(),
  merchant: z.string().nullable(),
  name: z.string(),
  paymentChannel: z.string().nullable(),
  pending: z.boolean().nullable(),
  region: z.string().nullable(),
  sortValue: z.string(),
  sortTime: z.iso.datetime({ offset: true }).optional(),
});

const rpcAggregateRowSchema = z.object({
  account: z
    .object({ id: z.string(), mask: z.string().nullable(), name: z.string() })
    .nullable(),
  average: z.coerce.number(),
  count: z.coerce.number().int().nonnegative(),
  currency: z.string(),
  group: z.string().nullable(),
  maximum: z.coerce.number(),
  minimum: z.coerce.number(),
  total: z.coerce.number(),
});

const rpcListResultSchema = z.object({
  rows: z.array(rpcListRowSchema).max(101),
  coverage: z.unknown().optional(),
});
const coverageItemsSchema = z.object({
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
});

export function classifyHistoryCoverage(value: unknown, range?: ResolvedRange) {
  const { items } = coverageItemsSchema.parse(value);
  const status = !items.length
    ? "no_accounts"
    : items.some((i) => i.historicalReady === false || !i.lastSyncedAt)
      ? "loading"
      : items.some(
            (i) =>
              i.historicalReady === null ||
              !i.requestedFrom ||
              i.connectionStatus !== "active",
          )
        ? "unknown"
        : !range
          ? "unknown"
          : range &&
              items.some((i) => i.requestedFrom && range.from < i.requestedFrom)
            ? "outside_requested_history"
            : "within_requested_window_unverified";
  return { status, items } as const;
}
const rpcAggregateResultSchema = z.object({
  rows: z.array(rpcAggregateRowSchema).max(101),
});
const rpcCashFlowRowSchema =
  transactionQueryResultSchema.shape.cashFlow.unwrap().element;
const rpcCashFlowResultSchema = z.object({
  rows: z.array(rpcCashFlowRowSchema).max(20),
});

export async function queryTransactions(input: {
  cursorSecret: string;
  query: TransactionQuery;
  signal?: AbortSignal;
  supabase: ServiceClient;
  userId: string;
  now?: Date;
}): Promise<TransactionQueryResult> {
  const query = transactionQuerySchema.parse(input.query);
  const timezone = await getUserTimezone(input.supabase, input.userId);
  const dateRange = resolveDateRange(
    query.filters.dateRange ??
      (query.operation === "aggregate" || query.operation === "cash_flow"
        ? { preset: "last_30_days" as const }
        : undefined),
    timezone,
    input.now ?? new Date(),
  );
  const effectiveQuery = buildRpcQuery(query, dateRange);
  if (query.operation === "list") effectiveQuery.timezone = timezone;
  const fingerprint = await queryFingerprint(effectiveQuery);
  const keyset = await decodeCursor(
    query.cursor,
    fingerprint,
    query.sort ?? { direction: "descending", field: "date" },
    input.cursorSecret,
  );
  if (keyset) effectiveQuery.keyset = keyset;

  const rpcName =
    query.operation === "cash_flow"
      ? "query_transaction_cash_flow_private"
      : query.operation === "list"
        ? "query_purchases_private"
        : "query_transactions_private";
  const request = input.supabase.rpc(rpcName, {
    p_query: effectiveQuery as Json,
    p_user_id: input.userId,
  });
  // This aborts the PostgREST HTTP request. PostgreSQL backend cancellation
  // still depends on the deployed PostgREST/database cancellation behavior.
  const { data, error } = await (input.signal
    ? request.abortSignal(input.signal)
    : request);
  if (error) throw new Error("Transaction query failed", { cause: error });
  let coverageData: unknown =
    query.operation === "list"
      ? rpcListResultSchema.parse(data).coverage
      : undefined;
  if (query.operation !== "list") {
    const coverageRequest = input.supabase.rpc("transaction_history_coverage", {
      p_query: effectiveQuery as Json,
      p_user_id: input.userId,
    });
    const coverageResult = await (input.signal
      ? coverageRequest.abortSignal(input.signal)
      : coverageRequest);
    if (coverageResult.error)
      throw new Error("Transaction coverage could not be checked");
    coverageData = coverageResult.data;
  }
  const coverage = classifyHistoryCoverage(
    coverageData ?? { items: [] },
    dateRange,
  );

  if (query.operation === "cash_flow") {
    const parsed = rpcCashFlowResultSchema.parse(data);
    return transactionQueryResultSchema.parse({
      coverage,
      cashFlow: parsed.rows,
      page: { hasMore: false, returned: parsed.rows.length },
      summary: {
        currency:
          parsed.rows.length === 1 ? (parsed.rows[0]?.currency ?? null) : null,
        dateRange,
        humanLabel: `${parsed.rows.length} currency-aware cash-flow summaries`,
      },
    });
  }

  if (query.operation === "aggregate") {
    const parsed = rpcAggregateResultSchema.parse(data);
    const hasMore = parsed.rows.length > query.limit;
    const aggregates = parsed.rows.slice(0, query.limit).map((row) => {
      const result: TransactionQueryResult["aggregates"] extends
        | (infer T)[]
        | undefined
        ? T
        : never = {
        account: row.account,
        currency: row.currency,
        group: row.group,
      };
      for (const metric of query.aggregate?.metrics ?? [])
        result[metric] = roundMoney(row[metric]);
      return result;
    });
    const calculation = buildCalculation({
      aggregates,
      dateRange,
      query,
      rawTotal: parsed.rows.length === 1 ? parsed.rows[0]?.total : undefined,
      timezone,
    });
    return transactionQueryResultSchema.parse({
      coverage,
      aggregates,
      ...(calculation ? { calculation } : {}),
      page: { hasMore, returned: aggregates.length },
      summary: {
        currency:
          aggregates.length === 1 ? (aggregates[0]?.currency ?? null) : null,
        dateRange,
        humanLabel: `${aggregates.length} currency-aware transaction groups`,
      },
    });
  }

  const parsed = rpcListResultSchema.parse(data);
  const hasMore = parsed.rows.length > query.limit;
  const pageRows = parsed.rows.slice(0, query.limit);
  const last = pageRows.at(-1);
  const currencies = new Set(pageRows.map((row) => row.currency));
  const records = pageRows.map((row) => ({
    account:
      row.accountId && row.accountName
        ? {
            id: row.accountId,
            mask: row.accountMask,
            name: row.accountName,
          }
        : null,
    source: row.source,
    walletEvidence:
      row.walletEventId && row.walletMatchStatus && row.walletOccurredAt
        ? {
            eventId: row.walletEventId,
            matchStatus: row.walletMatchStatus,
            occurredAt: new Date(row.walletOccurredAt).toISOString(),
            city: row.walletCity ?? null,
            region: row.walletRegion ?? null,
            country: row.walletCountry ?? null,
          }
        : null,
    amount: row.amount,
    category: row.category,
    currency: row.currency === "UNKNOWN" ? null : row.currency,
    date: row.date,
    datetime: row.datetime ? new Date(row.datetime).toISOString() : null,
    direction: row.direction,
    id: row.id,
    location:
      row.city || row.region || row.country
        ? {
            city: row.city ?? undefined,
            country: row.country ?? undefined,
            region: row.region ?? undefined,
          }
        : undefined,
    merchant: row.merchant,
    name: row.name,
    paymentChannel: row.paymentChannel,
    pending: row.pending,
  }));
  return transactionQueryResultSchema.parse({
    coverage,
    walletFilter: walletFilterInfo(query.filters),
    page: {
      hasMore,
      nextCursor:
        hasMore && last
          ? await encodeCursor(
              {
                id: last.id,
                sortValue: last.sortValue,
                source: last.source,
                sortTime: last.sortTime ?? `${last.date}T00:00:00Z`,
              },
              fingerprint,
              input.cursorSecret,
            )
          : undefined,
      returned: records.length,
    },
    records,
    summary: {
      currency:
        currencies.size === 1 && !currencies.has("UNKNOWN")
          ? ([...currencies][0] ?? null)
          : null,
      dateRange,
      humanLabel: `${records.length} matching transactions`,
    },
  });
}

export function walletFilterInfo(filters: TransactionQuery["filters"]) {
  const unsupportedFilters = [
    ...(filters.accountIds?.length ? ["accountIds" as const] : []),
    ...(filters.categories?.length ? ["categories" as const] : []),
    ...(filters.paymentChannels?.length ? ["paymentChannels" as const] : []),
    ...(filters.pending !== undefined ? ["pending" as const] : []),
  ];
  return { included: unsupportedFilters.length === 0, unsupportedFilters };
}

function buildRpcQuery(query: TransactionQuery, dateRange?: ResolvedRange) {
  const { dateRange: _, ...filters } = query.filters;
  return {
    aggregate: query.aggregate
      ? {
          groupBy: query.aggregate.timeGrain ?? query.aggregate.groupBy,
          metrics: query.aggregate.metrics,
        }
      : undefined,
    filters: { ...filters, from: dateRange?.from, to: dateRange?.to },
    timezone: undefined as string | undefined,
    limit: query.limit,
    operation: query.operation,
    sort:
      query.operation === "cash_flow"
        ? undefined
        : (query.sort ?? {
            direction: "descending" as const,
            field: "date" as const,
          }),
  } as {
    aggregate?: TransactionQuery["aggregate"];
    filters: Record<string, unknown>;
    timezone?: string;
    keyset?: {
      id: string;
      sortValue: string;
      source: "bank" | "wallet";
      sortTime: string;
    };
    limit: number;
    operation: TransactionQuery["operation"];
    sort?: NonNullable<TransactionQuery["sort"]>;
  };
}

function buildCalculation(input: {
  aggregates: NonNullable<TransactionQueryResult["aggregates"]>;
  dateRange?: ResolvedRange;
  query: TransactionQuery;
  rawTotal?: number;
  timezone: string;
}) {
  const ratePer = input.query.aggregate?.ratePer;
  if (!ratePer) return undefined;
  if (!input.dateRange)
    throw new Error("Rate normalization needs a date range");
  if (input.aggregates.length !== 1 || !input.aggregates[0])
    throw new Error("Rate normalization requires a single currency");
  const aggregate = input.aggregates[0];
  if (aggregate.total === undefined || input.rawTotal === undefined)
    throw new Error("Rate normalization requires a total");

  const inclusiveDays =
    daysBetween(input.dateRange.from, input.dateRange.to) + 1;
  const rateDays = { day: 1, week: 7, month: 30.436875 }[ratePer];
  const total = roundMoney(aggregate.total);
  const value = roundMoney((input.rawTotal / inclusiveDays) * rateDays);
  return {
    definition: {
      currency: aggregate.currency,
      direction: input.query.filters.direction ?? "all",
      measure: "total" as const,
      pendingIncluded: input.query.filters.pending !== false,
    },
    formula: `${total} / ${inclusiveDays} * ${rateDays}`,
    period: { ...input.dateRange, inclusiveDays, timezone: input.timezone },
    total,
    unit: `${aggregate.currency}/${ratePer}`,
    value,
  };
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function resolveDateRange(
  range: TransactionQuery["filters"]["dateRange"],
  timezone: string,
  now: Date,
): ResolvedRange | undefined {
  if (!range) return undefined;
  if (!("preset" in range) || !range.preset) {
    const from = range.from ?? "1900-01-01";
    const to = range.to ?? formatDateInTimezone(now, timezone);
    if (from > to) throw new Error("Date range starts after it ends");
    if (daysBetween(from, to) > 366)
      throw new Error("Date range cannot exceed 366 days");
    return { from, to };
  }
  const today = formatDateInTimezone(now, timezone);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (range.preset === "today") return { from: today, to: today };
  if (range.preset === "yesterday") {
    const day = shiftDate(today, -1);
    return { from: day, to: day };
  }
  if (range.preset === "last_30_days")
    return { from: shiftDate(today, -29), to: today };
  if (range.preset === "this_month")
    return { from: `${today.slice(0, 7)}-01`, to: today };
  if (range.preset === "last_month") {
    const last = new Date(Date.UTC(year, month - 2, 1));
    return {
      from: last.toISOString().slice(0, 10),
      to: shiftDate(`${year}-${String(month).padStart(2, "0")}-01`, -1),
    };
  }
  if (range.preset === "this_year") return { from: `${year}-01-01`, to: today };
  const thisWeek = startOfWeek(today);
  if (range.preset === "this_week") return { from: thisWeek, to: today };
  return { from: shiftDate(thisWeek, -7), to: shiftDate(thisWeek, -1) };
}

function daysBetween(from: string, to: string) {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

async function encodeCursor(
  keyset: {
    id: string;
    sortValue: string;
    source: "bank" | "wallet";
    sortTime: string;
  },
  fingerprint: string,
  secret: string,
) {
  const payload = Buffer.from(
    JSON.stringify({ fingerprint, ...keyset }),
    "utf8",
  ).toString("base64url");
  return `${payload}.${await cursorSignature(payload, secret)}`;
}

async function decodeCursor(
  cursor: string | undefined,
  fingerprint: string,
  sort: NonNullable<TransactionQuery["sort"]>,
  secret: string,
) {
  if (!cursor) return undefined;
  try {
    const [payload, signature] = cursor.split(".");
    if (
      !payload ||
      !signature ||
      !constantTimeEqual(signature, await cursorSignature(payload, secret))
    )
      throw new Error();
    const value = z
      .object({
        fingerprint: z.string(),
        id: z.uuid(),
        sortValue: z.string().max(100),
        source: z.enum(["bank", "wallet"]),
        sortTime: z.iso.datetime({ offset: true }),
      })
      .parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    if (value.fingerprint !== fingerprint) throw new Error();
    if (
      sort.field === "date" &&
      !z.iso.date().safeParse(value.sortValue).success
    )
      throw new Error();
    if (sort.field === "amount" && !/^\d+(?:\.\d+)?$/.test(value.sortValue))
      throw new Error();
    return {
      id: value.id,
      sortValue: value.sortValue,
      source: value.source,
      sortTime: value.sortTime,
    };
  } catch {
    throw new Error("Invalid transaction cursor");
  }
}

async function queryFingerprint(query: object) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(query)),
  );
  return Buffer.from(digest).toString("base64url").slice(0, 22);
}

async function cursorSignature(payload: string, secret: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  return Buffer.from(
    await crypto.subtle.sign("HMAC", key, encoder.encode(payload)),
  ).toString("base64url");
}

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1)
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return mismatch === 0;
}
