import {
  completeInvestigationInputSchema,
  startInvestigationInputSchema,
} from "@sentinel/schemas";
import { Hono } from "hono";
import { createSupabaseServiceClient } from "../lib/supabase";
import { sendTelegramMessage } from "../lib/telegram";
import { agentAuthMiddleware } from "../middleware/agent-auth";
import {
  completeInvestigation,
  InvestigationError,
  investigationAuditSummary,
  startInvestigation,
} from "../services/investigations";
import type { ApiEnv } from "../types";

export function createInternalInvestigationRoutes(
  dependencies: {
    createSupabase?: typeof createSupabaseServiceClient;
    start?: typeof startInvestigation;
    complete?: typeof completeInvestigation;
    notifyStarted?: typeof notifyInvestigationStarted;
  } = {},
) {
  const createSupabase =
    dependencies.createSupabase ?? createSupabaseServiceClient;
  const start = dependencies.start ?? startInvestigation;
  const complete = dependencies.complete ?? completeInvestigation;
  const notifyStarted =
    dependencies.notifyStarted ?? notifyInvestigationStarted;
  return new Hono<ApiEnv>()
    .use("*", agentAuthMiddleware)
    .post("/start", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "unknown";
      const startedAt = performance.now();
      const supabase = createSupabase();
      try {
        const input = startInvestigationInputSchema.parse(await c.req.json());
        const output = await start({ ...input, sessionId, supabase, userId });
        await audit(
          supabase,
          userId,
          "agent.investigation.started",
          output.investigationId,
          {
            operation: "start",
            investigationId: output.investigationId,
            durationMs: Math.round(performance.now() - startedAt),
            sessionId,
          },
        );
        const progressSent = await notifyStarted(
          supabase,
          userId,
          input.progressMessage,
        ).catch(() => false);
        await audit(
          supabase,
          userId,
          "agent.investigation.progress_sent",
          output.investigationId,
          {
            operation: "progress",
            investigationId: output.investigationId,
            sent: progressSent,
            sessionId,
          },
        ).catch(() => undefined);
        return c.json(output);
      } catch (error) {
        const failure = classify(error);
        await audit(
          supabase,
          userId,
          "agent.investigation.start_failed",
          null,
          {
            operation: "start",
            durationMs: Math.round(performance.now() - startedAt),
            sessionId,
            failure,
          },
        ).catch(() => undefined);
        return c.json(
          {
            error: "investigation_start_failed",
            message: safeMessage(failure),
          },
          statusFor(failure),
        );
      }
    })
    .post("/complete", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "unknown";
      const startedAt = performance.now();
      const supabase = createSupabase();
      let investigationId: string | undefined;
      try {
        const input = completeInvestigationInputSchema.parse(
          await c.req.json(),
        );
        investigationId = input.investigationId;
        const output = await complete({ completion: input, supabase, userId });
        await audit(
          supabase,
          userId,
          "agent.investigation.completed",
          output.investigationId,
          {
            operation: "complete",
            investigationId: output.investigationId,
            ...investigationAuditSummary(output.result),
            durationMs: Math.round(performance.now() - startedAt),
            sessionId,
          },
        );
        return c.json(output);
      } catch (error) {
        const failure = classify(error);
        await audit(
          supabase,
          userId,
          "agent.investigation.complete_failed",
          investigationId ?? null,
          {
            operation: "complete",
            investigationId,
            durationMs: Math.round(performance.now() - startedAt),
            sessionId,
            failure,
          },
        ).catch(() => undefined);
        return c.json(
          {
            error: "investigation_complete_failed",
            message: safeMessage(failure),
          },
          statusFor(failure),
        );
      }
    });
}

type Failure = "invalid" | "not_found" | "conflict" | "failed";
function classify(error: unknown): Failure {
  if (error instanceof InvestigationError)
    return error.kind === "database" ? "failed" : error.kind;
  if (error instanceof Error && error.name === "ZodError") return "invalid";
  return "failed";
}
function statusFor(failure: Failure): 400 | 404 | 409 | 503 {
  return failure === "invalid"
    ? 400
    : failure === "not_found"
      ? 404
      : failure === "conflict"
        ? 409
        : 503;
}
function safeMessage(failure: Failure) {
  return failure === "invalid"
    ? "Investigation request is invalid"
    : failure === "not_found"
      ? "Investigation target was not found"
      : failure === "conflict"
        ? "Investigation is no longer running"
        : "Investigation is temporarily unavailable";
}
async function audit(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  action: string,
  entityId: string | null,
  metadata: Record<string, unknown>,
) {
  const { error } = await supabase.from("audit_logs").insert({
    action,
    entity_type: "investigation",
    entity_id: entityId,
    metadata: metadata as never,
    user_id: userId,
  });
  if (error) throw error;
}

export const internalInvestigationRoutes = createInternalInvestigationRoutes();

async function notifyInvestigationStarted(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  progressMessage: string,
) {
  const { data, error } = await supabase
    .from("telegram_links")
    .select("telegram_chat_id")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .not("linked_at", "is", null)
    .not("telegram_chat_id", "is", null)
    .order("linked_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || data?.telegram_chat_id == null) return false;

  return sendTelegramMessage(data.telegram_chat_id, progressMessage);
}
