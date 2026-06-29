import { parseServerEnv } from "@sentinel/config";
import { transactionQuerySchema } from "@sentinel/schemas";
import { Hono } from "hono";
import { createSupabaseServiceClient } from "../lib/supabase";
import { agentAuthMiddleware } from "../middleware/agent-auth";
import { queryTransactions } from "../services/transaction-query";
import type { ApiEnv } from "../types";

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 30;
const MAX_BUCKETS = 10_000;

interface RateLimiter {
  size(): number;
  take(key: string, now?: number): boolean;
}

interface TransactionRouteDependencies {
  createSupabase?: typeof createSupabaseServiceClient;
  query?: typeof queryTransactions;
  rateLimiter?: RateLimiter;
  timeoutMs?: number;
}

export function createInternalTransactionRoutes(
  dependencies: TransactionRouteDependencies = {},
) {
  const createSupabase =
    dependencies.createSupabase ?? createSupabaseServiceClient;
  const runQuery = dependencies.query ?? queryTransactions;
  const rateLimiter = dependencies.rateLimiter ?? transactionRateLimiter;
  const timeoutMs = dependencies.timeoutMs ?? 8_000;
  return new Hono<ApiEnv>()
    .use("*", agentAuthMiddleware)
    .post("/query", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "unknown";
      if (!rateLimiter.take(`${userId}:${sessionId}`))
        return c.json({ error: "rate_limited" }, 429);

      const startedAt = performance.now();
      const supabase = createSupabase();
      const cursorSecret = parseServerEnv(
        process.env,
      ).SENTINEL_AGENT_AUTH_SECRET;
      if (!cursorSecret)
        return c.json({ error: "service_not_configured" }, 503);
      let query: ReturnType<typeof transactionQuerySchema.parse> | undefined;
      try {
        const validatedQuery = transactionQuerySchema.parse(await c.req.json());
        query = validatedQuery;
        await audit(supabase, userId, "agent.tool.query_transactions.started", {
          query: sanitizeQuery(validatedQuery),
          sessionId,
        });
        const result = await withTimeout(
          (signal) =>
            runQuery({
              cursorSecret,
              query: validatedQuery,
              signal,
              supabase,
              userId,
            }),
          timeoutMs,
        );
        await audit(
          supabase,
          userId,
          "agent.tool.query_transactions.completed",
          {
            durationMs: Math.round(performance.now() - startedAt),
            resultCount: result.page.returned,
            sessionId,
          },
        );
        return c.json(result);
      } catch (error) {
        await audit(supabase, userId, "agent.tool.query_transactions.failed", {
          durationMs: Math.round(performance.now() - startedAt),
          failure: classifyFailure(error),
          query: query ? sanitizeQuery(query) : undefined,
          sessionId,
        }).catch(() => undefined);
        const message =
          error instanceof Error &&
          /date range|cursor|too broad/i.test(error.message)
            ? error.message
            : "Transaction query could not be completed";
        const failure = classifyFailure(error);
        const status =
          failure === "invalid_query" ? 400 : failure === "timeout" ? 504 : 503;
        return c.json({ error: "transaction_query_failed", message }, status);
      }
    });
}

function withTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error("Transaction query timed out");
      reject(error);
      controller.abort(error);
    }, timeoutMs);
  });
  return Promise.race([operation(controller.signal), timeout]).finally(() =>
    clearTimeout(timer),
  );
}

export function createTransactionRateLimiter(input?: {
  maxBuckets?: number;
  maxRequests?: number;
  windowMs?: number;
}): RateLimiter {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const maxBuckets = Math.max(1, input?.maxBuckets ?? MAX_BUCKETS);
  const maxRequests = Math.max(1, input?.maxRequests ?? MAX_REQUESTS);
  const windowMs = Math.max(1, input?.windowMs ?? WINDOW_MS);

  return {
    size: () => buckets.size,
    take(key, now = Date.now()) {
      const bucket = buckets.get(key);
      if (bucket && bucket.resetAt > now) {
        if (bucket.count >= maxRequests) return false;
        bucket.count += 1;
        return true;
      }
      if (bucket) buckets.delete(key);

      for (const [candidate, value] of buckets) {
        if (value.resetAt <= now) buckets.delete(candidate);
      }
      while (buckets.size >= maxBuckets) {
        const oldest = buckets.keys().next().value;
        if (oldest === undefined) break;
        buckets.delete(oldest);
      }
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    },
  };
}

const transactionRateLimiter = createTransactionRateLimiter();

export const internalTransactionRoutes = createInternalTransactionRoutes();

function sanitizeQuery(query: ReturnType<typeof transactionQuerySchema.parse>) {
  const filterKeys = Object.entries(query.filters)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key)
    .sort();

  return {
    operation: query.operation,
    filterKeys,
    accountCount: query.filters.accountIds?.length ?? 0,
    aggregate: query.aggregate
      ? {
          metrics: query.aggregate.metrics,
          groupBy: query.aggregate.groupBy,
          timeGrain: query.aggregate.timeGrain,
          ratePer: query.aggregate.ratePer,
        }
      : null,
    sort: query.sort ?? null,
    limit: query.limit,
    hasCursor: Boolean(query.cursor),
  };
}

function classifyFailure(error: unknown) {
  if (!(error instanceof Error)) return "unknown";
  if (/timed out/i.test(error.message)) return "timeout";
  if (/cursor|date range/i.test(error.message)) return "invalid_query";
  return "query_failed";
}

async function audit(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  action: string,
  metadata: Record<string, unknown>,
) {
  const { error } = await supabase.from("audit_logs").insert({
    action,
    entity_type: "transaction_query",
    metadata: metadata as never,
    user_id: userId,
  });
  if (error) throw error;
}
