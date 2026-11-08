import {
  completeInvestigationInputSchema,
  completeProactiveBatchInputSchema,
  completeProactiveBatchOutputSchema,
  findInvestigationContextsInputSchema,
  getProactiveBatchStatusInputSchema,
  investigationActionInputSchema,
  proactiveBatchContextInputSchema,
  proactiveBatchContextSchema,
  recordBatchTriageInputSchema,
  recordBatchTriageOutputSchema,
  startInvestigationInputSchema,
} from "@sentinel/schemas";
import { Hono } from "hono";
import { notifyAgentProgress } from "../lib/agent-progress";
import { createSupabaseServiceClient } from "../lib/supabase";
import { agentAuthMiddleware } from "../middleware/agent-auth";
import {
  applyInvestigationAction,
  completeInvestigation,
  findInvestigationContexts,
  InvestigationError,
  investigationAuditSummary,
  startInvestigation,
} from "../services/investigations";
import {
  completeProactiveBatch,
  getProactiveBatchContext,
  getProactiveInvestigationStatus,
  ProactiveBatchError,
  recordProactiveBatchTriage,
} from "../services/proactive-investigations";
import type { ApiEnv } from "../types";

export function createInternalInvestigationRoutes(
  dependencies: {
    createSupabase?: typeof createSupabaseServiceClient;
    start?: typeof startInvestigation;
    complete?: typeof completeInvestigation;
    find?: typeof findInvestigationContexts;
    act?: typeof applyInvestigationAction;
    notifyStarted?: typeof notifyInvestigationStarted;
  } = {},
) {
  const createSupabase =
    dependencies.createSupabase ?? createSupabaseServiceClient;
  const start = dependencies.start ?? startInvestigation;
  const complete = dependencies.complete ?? completeInvestigation;
  const find = dependencies.find ?? findInvestigationContexts;
  const act = dependencies.act ?? applyInvestigationAction;
  const notifyStarted =
    dependencies.notifyStarted ?? notifyInvestigationStarted;
  return new Hono<ApiEnv>()
    .use("*", agentAuthMiddleware)
    .post("/contexts", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "unknown";
      const supabase = createSupabase();
      try {
        const query = findInvestigationContextsInputSchema.parse(
          await c.req.json(),
        );
        const output = await find({ query, supabase, userId });
        await audit(
          supabase,
          userId,
          "agent.investigation.context_loaded",
          null,
          {
            operation: "context",
            selector: query.selector.kind,
            count: output.cases.length,
            sessionId,
          },
        );
        return c.json(output);
      } catch (error) {
        const failure = classify(error);
        return c.json(
          {
            error: "investigation_context_failed",
            message: safeMessage(failure),
          },
          statusFor(failure),
        );
      }
    })
    .post("/action", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "unknown";
      const supabase = createSupabase();
      try {
        const command = investigationActionInputSchema.parse(
          await c.req.json(),
        );
        const output = await act({ command, sessionId, supabase, userId });
        await audit(
          supabase,
          userId,
          "agent.investigation.action_recorded",
          command.investigationId,
          { operation: "action", kind: command.action.kind, sessionId },
        );
        if (
          output.kind === "investigation_started" &&
          command.action.kind === "investigate_further"
        ) {
          await notifyStarted(
            supabase,
            userId,
            sessionId,
            command.action.progressMessage,
          ).catch(() => false);
        }
        return c.json(output);
      } catch (error) {
        const failure = classify(error);
        return c.json(
          {
            error: "investigation_action_failed",
            message: safeMessage(failure),
          },
          statusFor(failure),
        );
      }
    })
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
        if (input.progressMessage) {
          const progressSent = await notifyStarted(
            supabase,
            userId,
            sessionId,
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
        }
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
        const output = await complete({
          completion: input,
          sessionId,
          supabase,
          userId,
        });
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
    })
    .post("/batch/context", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "";
      const supabase = createSupabase();
      try {
        const input = proactiveBatchContextInputSchema.parse(
          await c.req.json(),
        );
        const output = proactiveBatchContextSchema.parse(
          await getProactiveBatchContext({
            ...input,
            sessionId,
            supabase,
            userId,
          }),
        );
        await audit(
          supabase,
          userId,
          "agent.proactive_batch.context_loaded",
          input.batchId,
          {
            itemCount: output.items.length,
            operation: "batch_context",
            sessionId,
          },
        );
        return c.json(output);
      } catch (error) {
        const failure = classify(error);
        return c.json(
          {
            error: "proactive_batch_context_failed",
            message: safeMessage(failure),
          },
          statusFor(failure),
        );
      }
    })
    .post("/batch/triage", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "";
      const supabase = createSupabase();
      try {
        const triage = recordBatchTriageInputSchema.parse(await c.req.json());
        const output = recordBatchTriageOutputSchema.parse(
          await recordProactiveBatchTriage({
            triage,
            sessionId,
            supabase,
            userId,
          }),
        );
        await audit(
          supabase,
          userId,
          "agent.proactive_batch.item_triaged",
          triage.batchId,
          {
            operation: "batch_triage",
            transactionId: triage.transactionId,
            sessionId,
          },
        );
        return c.json(output);
      } catch (error) {
        const failure = classify(error);
        return c.json(
          {
            error: "proactive_batch_triage_failed",
            message: safeMessage(failure),
          },
          statusFor(failure),
        );
      }
    })
    .post("/batch/complete", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "";
      const supabase = createSupabase();
      try {
        const completion = completeProactiveBatchInputSchema.parse(
          await c.req.json(),
        );
        const output = completeProactiveBatchOutputSchema.parse(
          await completeProactiveBatch({
            completion,
            sessionId,
            supabase,
            userId,
          }),
        );
        await audit(
          supabase,
          userId,
          "agent.proactive_batch.decision_recorded",
          output.batchId,
          {
            decision: output.decision.kind,
            operation: "batch_complete",
            sessionId,
          },
        );
        return c.json(output);
      } catch (error) {
        const failure = classify(error);
        return c.json(
          {
            error: "proactive_batch_completion_failed",
            message: safeMessage(failure),
          },
          statusFor(failure),
        );
      }
    })
    .post("/batch/status", async (c) => {
      const userId = c.get("userId");
      const supabase = createSupabase();
      try {
        getProactiveBatchStatusInputSchema.parse(await c.req.json());
        const output = await getProactiveInvestigationStatus({
          supabase,
          userId,
        });
        await audit(
          supabase,
          userId,
          "agent.proactive_batch.status_loaded",
          null,
          {
            batchCount: output.batches.length,
            operation: "batch_status",
          },
        );
        return c.json(output);
      } catch (error) {
        const failure = classify(error);
        return c.json(
          {
            error: "proactive_batch_status_failed",
            message: safeMessage(failure),
          },
          statusFor(failure),
        );
      }
    });
}

type Failure = "invalid" | "not_found" | "conflict" | "failed";
function classify(error: unknown): Failure {
  if (error instanceof ProactiveBatchError)
    return error.kind === "database" ? "failed" : error.kind;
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
        ? "Investigation changed or the requested action cannot be applied; reload the case or batch and check current Wallet evidence"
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
  sessionId: string,
  progressMessage: string,
) {
  return notifyAgentProgress(supabase, userId, sessionId, progressMessage);
}
