import type { Database, Json } from "@sentinel/db";
import {
  type TransactionQuery,
  type TransactionQueryResult,
  transactionQueryResultSchema,
  transactionQuerySchema,
} from "@sentinel/schemas";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const DEFAULT_TIMEZONE = "UTC";

type ServiceClient = SupabaseClient<Database>;

interface ResolvedRange {
  from: string;
  to: string;
}

const rpcListRowSchema = z.object({
  accountId: z.string(),
  accountMask: z.string().nullable(),
  accountName: z.string(),
  amount: z.coerce.number().nonnegative(),
  category: z.string(),
  city: z.string().nullable(),
  country: z.string().nullable(),
  currency: z.string(),
  date: z.iso.date(),
  datetime: z.string().datetime().nullable(),
  direction: z.enum(["inflow", "outflow"]),
  id: z.string(),
  merchant: z.string().nullable(),
  name: z.string(),
  paymentChannel: z.string().nullable(),
  pending: z.boolean(),
  region: z.string().nullable(),
  sortValue: z.string(),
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
});
const rpcAggregateResultSchema = z.object({
  rows: z.array(rpcAggregateRowSchema).max(101),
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
  const timezone = await getTimezone(input.supabase, input.userId);
  const dateRange = resolveDateRange(
    query.filters.dateRange ??
      (query.operation === "aggregate"
        ? { preset: "last_30_days" as const }
        : undefined),
    timezone,
    input.now ?? new Date(),
  );
  const effectiveQuery = buildRpcQuery(query, dateRange);
  const fingerprint = await queryFingerprint(effectiveQuery);
  const keyset = await decodeCursor(
    query.cursor,
    fingerprint,
    query.sort ?? { direction: "descending", field: "date" },
    input.cursorSecret,
  );
  if (keyset) effectiveQuery.keyset = keyset;

  const request = input.supabase.rpc("query_transactions_private", {
    p_query: effectiveQuery as Json,
    p_user_id: input.userId,
  });
  // This aborts the PostgREST HTTP request. PostgreSQL backend cancellation
  // still depends on the deployed PostgREST/database cancellation behavior.
  const { data, error } = await (input.signal
    ? request.abortSignal(input.signal)
    : request);
  if (error) throw new Error("Transaction query failed", { cause: error });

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
    account: {
      id: row.accountId,
      mask: row.accountMask,
      name: row.accountName,
    },
    amount: row.amount,
    category: row.category,
    currency: row.currency === "UNKNOWN" ? null : row.currency,
    date: row.date,
    datetime: row.datetime,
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
    page: {
      hasMore,
      nextCursor:
        hasMore && last
          ? await encodeCursor(
              { id: last.id, sortValue: last.sortValue },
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
    limit: query.limit,
    operation: query.operation,
    sort: query.sort ?? {
      direction: "descending" as const,
      field: "date" as const,
    },
  } as {
    aggregate?: TransactionQuery["aggregate"];
    filters: Record<string, unknown>;
    keyset?: { id: string; sortValue: string };
    limit: number;
    operation: TransactionQuery["operation"];
    sort: NonNullable<TransactionQuery["sort"]>;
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

async function getTimezone(supabase: ServiceClient, userId: string) {
  const { data, error } = await supabase
    .from("profiles")
    .select("timezone")
    .eq("id", userId)
    .maybeSingle();
  if (error)
    throw new Error("Could not load profile timezone", { cause: error });
  const timezone = data?.timezone ?? DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
    return timezone;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

export function resolveDateRange(
  range: TransactionQuery["filters"]["dateRange"],
  timezone: string,
  now: Date,
): ResolvedRange | undefined {
  if (!range) return undefined;
  if (!("preset" in range) || !range.preset) {
    const from = range.from ?? "1900-01-01";
    const to = range.to ?? formatDate(now, timezone);
    if (from > to) throw new Error("Date range starts after it ends");
    if (daysBetween(from, to) > 366)
      throw new Error("Date range cannot exceed 366 days");
    return { from, to };
  }
  const today = formatDate(now, timezone);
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

function formatDate(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: timezone,
    year: "numeric",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function shiftDate(date: string, days: number) {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

function startOfWeek(date: string) {
  const value = new Date(`${date}T00:00:00Z`);
  return shiftDate(date, -((value.getUTCDay() + 6) % 7));
}

function daysBetween(from: string, to: string) {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

async function encodeCursor(
  keyset: { id: string; sortValue: string },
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
    return { id: value.id, sortValue: value.sortValue };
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
