import { publicResearchInputSchema } from "@sentinel/schemas";
import { Hono } from "hono";
import type { PlaidApi } from "plaid";
import { notifyAgentProgress } from "../lib/agent-progress";
import { createSupabaseServiceClient } from "../lib/supabase";
import { agentAuthMiddleware } from "../middleware/agent-auth";
import {
  preparePublicResearch,
  ResearchError,
  searchPublicResearch,
} from "../services/research";
import type { ApiEnv } from "../types";

interface ResearchRouteDependencies {
  createSupabase?: typeof createSupabaseServiceClient;
  prepare?: typeof preparePublicResearch;
  plaid?: Pick<PlaidApi, "institutionsGetById" | "itemGet">;
  search?: typeof searchPublicResearch;
  notifyProgress?: typeof notifyAgentProgress;
}

export function createInternalResearchRoutes(
  dependencies: ResearchRouteDependencies = {},
) {
  const createSupabase =
    dependencies.createSupabase ?? createSupabaseServiceClient;
  const prepare = dependencies.prepare ?? preparePublicResearch;
  const search = dependencies.search ?? searchPublicResearch;
  const notifyProgress = dependencies.notifyProgress ?? notifyAgentProgress;

  return new Hono<ApiEnv>()
    .use("*", agentAuthMiddleware)
    .post("/search", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "unknown";
      const supabase = createSupabase();
      const started = performance.now();
      let safeInput:
        | {
            maxResults: number;
            mode: "general" | "investigation";
            objective?: string;
            timeRange?: string;
            topic: string;
          }
        | undefined;
      try {
        const request = publicResearchInputSchema.parse(await c.req.json());
        safeInput = {
          maxResults: request.maxResults,
          mode: request.mode,
          ...(request.mode === "investigation"
            ? { objective: request.objective }
            : {}),
          ...(request.timeRange ? { timeRange: request.timeRange } : {}),
          topic: request.topic,
        };
        const prepared = await prepare({
          request,
          sessionId,
          supabase,
          userId,
          ...(dependencies.plaid ? { plaid: dependencies.plaid } : {}),
        });
        const progressSent =
          request.mode === "general"
            ? await notifyProgress(
                supabase,
                userId,
                sessionId,
                request.progressMessage,
              ).catch(() => false)
            : false;
        const result = await search(prepared);
        await audit(supabase, userId, "agent.tool.public_research.completed", {
          ...safeInput,
          durationMs: Math.round(performance.now() - started),
          resultCount: result.results.length,
          progressSent,
          sessionId,
        });
        return c.json(result);
      } catch (error) {
        const invalid = error instanceof Error && error.name === "ZodError";
        const failure = invalid ? "invalid_query" : classifyFailure(error);
        await audit(supabase, userId, "agent.tool.public_research.failed", {
          ...(safeInput ?? {}),
          durationMs: Math.round(performance.now() - started),
          failure,
          sessionId,
        }).catch(() => undefined);
        return c.json(
          {
            error: "public_research_failed",
            message:
              failure === "privacy_boundary"
                ? "Use investigation research for private financial context"
                : failure === "not_found"
                  ? "Privacy-safe public provider context is unavailable"
                  : invalid
                    ? "Public research query is invalid"
                    : "Public research is temporarily unavailable",
          },
          statusFor(failure),
        );
      }
    });
}

function classifyFailure(error: unknown) {
  if (!(error instanceof ResearchError)) return "provider_failure" as const;
  if (error.kind === "conflict") return "privacy_boundary" as const;
  if (error.kind === "not_found") return "not_found" as const;
  if (error.kind === "not_configured") return "not_configured" as const;
  if (error.kind === "database") return "database_failure" as const;
  return "provider_failure" as const;
}

function statusFor(
  failure: ReturnType<typeof classifyFailure> | "invalid_query",
): 400 | 404 | 409 | 503 {
  if (failure === "invalid_query") return 400;
  if (failure === "not_found") return 404;
  if (failure === "privacy_boundary") return 409;
  return 503;
}

async function audit(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  action: string,
  metadata: Record<string, unknown>,
) {
  const { error } = await supabase.from("audit_logs").insert({
    action,
    entity_type: "public_research",
    metadata: metadata as never,
    user_id: userId,
  });
  if (error) throw error;
}

export const internalResearchRoutes = createInternalResearchRoutes();
