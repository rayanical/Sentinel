import { parseServerEnv } from "@sentinel/config";
import {
  type CreateGmailDraftInput,
  connectGmailInputSchema,
  createGmailDraftInputSchema,
  resolvedGmailDraftInputSchema,
  searchGmailInputSchema,
} from "@sentinel/schemas";
import { Hono } from "hono";
import { createSupabaseServiceClient } from "../lib/supabase";
import { agentAuthMiddleware } from "../middleware/agent-auth";
import {
  classifyGmailError,
  connectGmail,
  createGmailDraft,
  GmailDraftRecipientError,
  searchGmail,
} from "../services/gmail";
import {
  getOwnedInvestigationContext,
  InvestigationError,
} from "../services/investigations";
import { verifySupportRecipientEvidence } from "../services/support-recipient-evidence";
import type { ApiEnv } from "../types";

interface GmailRouteDependencies {
  connect?: typeof connectGmail;
  search?: typeof searchGmail;
  draft?: typeof createGmailDraft;
  getCase?: typeof getOwnedInvestigationContext;
  createSupabase?: typeof createSupabaseServiceClient;
  timeoutMs?: number;
}

export function createInternalGmailRoutes(
  dependencies: GmailRouteDependencies = {},
) {
  const connect = dependencies.connect ?? connectGmail;
  const search = dependencies.search ?? searchGmail;
  const draft = dependencies.draft ?? createGmailDraft;
  const getCase = dependencies.getCase ?? getOwnedInvestigationContext;
  const createSupabase =
    dependencies.createSupabase ?? createSupabaseServiceClient;
  const timeoutMs = dependencies.timeoutMs ?? 10_000;

  return new Hono<ApiEnv>()
    .use("*", agentAuthMiddleware)
    .post("/draft", async (c) => {
      const userId = c.get("userId");
      const sessionId = c.req.header("X-Eve-Session-Id") ?? "unknown";
      const supabase = createSupabase();
      let safeInput:
        | {
            investigationId: string;
            purpose: string;
            recipientSource: string;
            subjectLength: number;
            bodyLength: number;
          }
        | undefined;
      try {
        const input = createGmailDraftInputSchema.parse(await c.req.json());
        safeInput = {
          investigationId: input.investigationId,
          purpose: input.purpose,
          recipientSource: input.recipient.kind,
          subjectLength: input.subject.length,
          bodyLength: input.body.length,
        };
        await getCase({
          supabase,
          userId,
          investigationId: input.investigationId,
        });
        const resolvedInput = await resolveDraftRecipient({
          input,
          userId,
          secret: parseServerEnv(process.env).SENTINEL_AGENT_AUTH_SECRET,
        });
        const result = await withTimeout(
          () => draft(userId, resolvedInput),
          dependencies.timeoutMs ?? 25_000,
        );
        await audit(supabase, userId, "agent.tool.gmail_draft.completed", {
          operation: "draft",
          ...safeInput,
          status: result.status,
          sessionId,
        });
        return c.json(result);
      } catch (error) {
        const invalid =
          error instanceof GmailDraftRecipientError ||
          (error instanceof Error && error.name === "ZodError");
        const notFound =
          error instanceof InvestigationError && error.kind === "not_found";
        await audit(supabase, userId, "agent.tool.gmail_draft.failed", {
          operation: "draft",
          ...safeInput,
          failure: invalid
            ? "invalid_request"
            : notFound
              ? "case_not_found"
              : classifyGmailError(error),
          sessionId,
        }).catch(() => undefined);
        if (error instanceof GmailTimeoutError)
          return c.json({ provider: "gmail", status: "unknown" });
        return c.json(
          {
            error: "gmail_draft_failed",
            message: invalid
              ? "Draft request or recipient evidence is invalid; use a verified address"
              : notFound
                ? "Investigation was not found"
                : "Draft save could not be confirmed. Check Gmail Drafts before trying again.",
          },
          invalid ? 400 : notFound ? 404 : statusFor(classifyGmailError(error)),
        );
      }
    })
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

async function resolveDraftRecipient(input: {
  input: CreateGmailDraftInput;
  userId: string;
  secret: string | undefined;
}) {
  if (input.input.recipient.kind !== "research_evidence")
    return resolvedGmailDraftInputSchema.parse(input.input);
  if (!input.secret)
    throw new GmailDraftRecipientError("Recipient evidence is unavailable");
  const evidence = await verifySupportRecipientEvidence({
    expected: {
      investigationId: input.input.investigationId,
      purpose: input.input.purpose,
      userId: input.userId,
    },
    secret: input.secret,
    token: input.input.recipient.evidenceToken,
  });
  if (!evidence)
    throw new GmailDraftRecipientError("Recipient evidence is invalid");
  return resolvedGmailDraftInputSchema.parse({
    ...input.input,
    recipient: { kind: "user_provided", email: evidence.email },
  });
}

function withTimeout<T>(operation: () => Promise<T>, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    operation(),
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new GmailTimeoutError("Gmail operation timed out")),
        timeoutMs,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

class GmailTimeoutError extends Error {}

function statusFor(
  failure: ReturnType<typeof classifyGmailError>,
): 403 | 429 | 503 {
  return failure === "authorization_required"
    ? 403
    : failure === "rate_limited"
      ? 429
      : 503;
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
