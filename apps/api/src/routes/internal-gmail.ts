import {
  connectGmailInputSchema,
  searchGmailInputSchema,
} from "@sentinel/schemas";
import { Hono } from "hono";
import { createSupabaseServiceClient } from "../lib/supabase";
import { agentAuthMiddleware } from "../middleware/agent-auth";
import {
  classifyGmailError,
  connectGmail,
  searchGmail,
} from "../services/gmail";
import type { ApiEnv } from "../types";

interface GmailRouteDependencies {
  connect?: typeof connectGmail;
  search?: typeof searchGmail;
  createSupabase?: typeof createSupabaseServiceClient;
  timeoutMs?: number;
}

export function createInternalGmailRoutes(
  dependencies: GmailRouteDependencies = {},
) {
  const connect = dependencies.connect ?? connectGmail;
  const search = dependencies.search ?? searchGmail;
  const createSupabase =
    dependencies.createSupabase ?? createSupabaseServiceClient;
  const timeoutMs = dependencies.timeoutMs ?? 10_000;

  return new Hono<ApiEnv>()
    .use("*", agentAuthMiddleware)
    .post("/connect", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "unknown";
      const started = performance.now();
      const supabase = createSupabase();
      try {
        connectGmailInputSchema.parse(await c.req.json());
        const result = await withTimeout(() => connect(userId), timeoutMs);
        await audit(supabase, userId, "agent.tool.gmail_connect.completed", {
          operation: "connect",
          status: result.status,
          durationMs: Math.round(performance.now() - started),
          sessionId,
        });
        return c.json(result);
      } catch (error) {
        const invalid = error instanceof Error && error.name === "ZodError";
        const failure = classifyGmailError(error);
        await audit(supabase, userId, "agent.tool.gmail_connect.failed", {
          operation: "connect",
          status: "failed",
          durationMs: Math.round(performance.now() - started),
          sessionId,
          failure: invalid ? "invalid_query" : failure,
        }).catch(() => undefined);
        return c.json(
          {
            error: "gmail_connect_failed",
            message: invalid
              ? "Gmail connection request is invalid"
              : "Gmail connection is temporarily unavailable",
          },
          invalid ? 400 : statusFor(failure),
        );
      }
    })
    .post("/search", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "unknown";
      const started = performance.now();
      const supabase = createSupabase();
      let safeInput:
        | { includeSpamTrash: boolean; maxResults: number; queryLength: number }
        | undefined;
      try {
        const input = searchGmailInputSchema.parse(await c.req.json());
        safeInput = {
          includeSpamTrash: input.includeSpamTrash,
          maxResults: input.maxResults,
          queryLength: input.query.length,
        };
        const result = await withTimeout(
          () => search(userId, input),
          timeoutMs,
        );
        await audit(supabase, userId, "agent.tool.gmail_search.completed", {
          operation: "search",
          status: result.status,
          resultCount: result.messages.length,
          ...safeInput,
          durationMs: Math.round(performance.now() - started),
          sessionId,
        });
        return c.json(result);
      } catch (error) {
        const invalid = error instanceof Error && error.name === "ZodError";
        const failure = classifyGmailError(error);
        await audit(supabase, userId, "agent.tool.gmail_search.failed", {
          operation: "search",
          status: "failed",
          ...(safeInput ?? {}),
          durationMs: Math.round(performance.now() - started),
          sessionId,
          failure: invalid ? "invalid_query" : failure,
        }).catch(() => undefined);
        return c.json(
          {
            error: "gmail_search_failed",
            message: invalid
              ? "Gmail query is invalid"
              : "Gmail is temporarily unavailable",
          },
          invalid ? 400 : statusFor(failure),
        );
      }
    });
}

function withTimeout<T>(operation: () => Promise<T>, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    operation(),
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Gmail operation timed out")),
        timeoutMs,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

function statusFor(failure: ReturnType<typeof classifyGmailError>): 429 | 503 {
  return failure === "rate_limited" ? 429 : 503;
}

async function audit(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  action: string,
  metadata: Record<string, unknown>,
) {
  const { error } = await supabase.from("audit_logs").insert({
    action,
    entity_type: "gmail",
    metadata: metadata as never,
    user_id: userId,
  });
  if (error) throw error;
}

export const internalGmailRoutes = createInternalGmailRoutes();
