import { parseServerEnv } from "@sentinel/config";
import {
  type AgentSessionAuth,
  getAuthenticatedUserId,
  signAgentToken,
} from "@sentinel/core";
import {
  type CompleteInvestigationInput,
  type CompleteProactiveBatchInput,
  completeInvestigationInputSchema,
  completeInvestigationOutputSchema,
  completeProactiveBatchInputSchema,
  completeProactiveBatchOutputSchema,
  type FindInvestigationContextsInput,
  findInvestigationContextsInputSchema,
  findInvestigationContextsOutputSchema,
  getProactiveBatchStatusInputSchema,
  getProactiveBatchStatusOutputSchema,
  type InvestigationActionInput,
  investigationActionInputSchema,
  investigationActionOutputSchema,
  type ProactiveBatchContext,
  type ProactiveBatchContextInput,
  proactiveBatchContextInputSchema,
  proactiveBatchContextSchema,
  type RecordBatchTriageInput,
  recordBatchTriageInputSchema,
  recordBatchTriageOutputSchema,
  type StartInvestigationInput,
  startInvestigationInputSchema,
  startInvestigationOutputSchema,
} from "@sentinel/schemas";

type RuntimeEnv = Record<string, string | undefined>;

async function callInvestigationApi(
  path:
    | "start"
    | "complete"
    | "contexts"
    | "action"
    | "batch/context"
    | "batch/triage"
    | "batch/complete"
    | "batch/status",
  body: unknown,
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  const userId = getAuthenticatedUserId(auth);
  const runtimeEnv =
    dependencies?.env ??
    (globalThis as { process?: { env: RuntimeEnv } }).process?.env ??
    {};
  const env = parseServerEnv(runtimeEnv);
  if (!env.SENTINEL_AGENT_AUTH_SECRET)
    throw new Error("Agent API authentication is not configured");
  const token = await signAgentToken(
    { audience: "sentinel-api", issuer: "sentinel-eve", userId },
    env.SENTINEL_AGENT_AUTH_SECRET,
  );
  const response = await (dependencies?.fetch ?? fetch)(
    `${env.SENTINEL_API_URL}/internal/investigations/${path}`,
    {
      body: JSON.stringify(body),
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Eve-Session-Id": sessionId,
      },
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    },
  );
  if (!response.ok) {
    const result = (await response.json().catch(() => ({}))) as {
      message?: string;
    };
    throw new Error(
      result.message ?? "Investigation is temporarily unavailable",
    );
  }
  return response.json();
}

export async function startInvestigation(
  input: StartInvestigationInput,
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  const parsed = startInvestigationInputSchema.parse(input);
  return startInvestigationOutputSchema.parse(
    await callInvestigationApi("start", parsed, auth, sessionId, dependencies),
  );
}

export async function completeInvestigation(
  input: CompleteInvestigationInput,
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  const parsed = completeInvestigationInputSchema.parse(input);
  return completeInvestigationOutputSchema.parse(
    await callInvestigationApi(
      "complete",
      parsed,
      auth,
      sessionId,
      dependencies,
    ),
  );
}

export async function findInvestigationContexts(
  input: FindInvestigationContextsInput,
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  const parsed = findInvestigationContextsInputSchema.parse(input);
  return findInvestigationContextsOutputSchema.parse(
    await callInvestigationApi(
      "contexts",
      parsed,
      auth,
      sessionId,
      dependencies,
    ),
  );
}

export async function applyInvestigationAction(
  input: InvestigationActionInput,
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  const parsed = investigationActionInputSchema.parse(input);
  return investigationActionOutputSchema.parse(
    await callInvestigationApi("action", parsed, auth, sessionId, dependencies),
  );
}

export async function getProactiveBatch(
  input: ProactiveBatchContextInput,
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
): Promise<ProactiveBatchContext> {
  const parsed = proactiveBatchContextInputSchema.parse(input);
  return proactiveBatchContextSchema.parse(
    await callInvestigationApi(
      "batch/context",
      parsed,
      auth,
      sessionId,
      dependencies,
    ),
  );
}

export async function recordProactiveBatchTriage(
  input: RecordBatchTriageInput,
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  const parsed = recordBatchTriageInputSchema.parse(input);
  return recordBatchTriageOutputSchema.parse(
    await callInvestigationApi(
      "batch/triage",
      parsed,
      auth,
      sessionId,
      dependencies,
    ),
  );
}

export async function completeProactiveBatch(
  input: CompleteProactiveBatchInput,
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  const parsed = completeProactiveBatchInputSchema.parse(input);
  return completeProactiveBatchOutputSchema.parse(
    await callInvestigationApi(
      "batch/complete",
      parsed,
      auth,
      sessionId,
      dependencies,
    ),
  );
}

export async function getProactiveInvestigationStatus(
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  return getProactiveBatchStatusOutputSchema.parse(
    await callInvestigationApi(
      "batch/status",
      getProactiveBatchStatusInputSchema.parse({}),
      auth,
      sessionId,
      dependencies,
    ),
  );
}

export {
  completeInvestigationInputSchema,
  completeInvestigationOutputSchema,
  completeProactiveBatchInputSchema,
  completeProactiveBatchOutputSchema,
  findInvestigationContextsInputSchema,
  findInvestigationContextsOutputSchema,
  getProactiveBatchStatusInputSchema,
  getProactiveBatchStatusOutputSchema,
  investigationActionInputSchema,
  investigationActionOutputSchema,
  proactiveBatchContextInputSchema,
  proactiveBatchContextSchema,
  recordBatchTriageInputSchema,
  recordBatchTriageOutputSchema,
  startInvestigationInputSchema,
  startInvestigationOutputSchema,
};
