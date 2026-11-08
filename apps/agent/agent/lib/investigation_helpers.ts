import { parseServerEnv } from "@sentinel/config";
import {
  type AgentSessionAuth,
  getAuthenticatedUserId,
  signAgentToken,
} from "@sentinel/core";
import {
  type CompleteInvestigationInput,
  completeInvestigationInputSchema,
  completeInvestigationOutputSchema,
  type FindInvestigationContextsInput,
  findInvestigationContextsInputSchema,
  findInvestigationContextsOutputSchema,
  type InvestigationActionInput,
  investigationActionInputSchema,
  investigationActionOutputSchema,
  type StartInvestigationInput,
  startInvestigationInputSchema,
  startInvestigationOutputSchema,
} from "@sentinel/schemas";

type RuntimeEnv = Record<string, string | undefined>;

async function callInvestigationApi(
  path: "start" | "complete" | "contexts" | "action",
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

export {
  completeInvestigationInputSchema,
  completeInvestigationOutputSchema,
  findInvestigationContextsInputSchema,
  findInvestigationContextsOutputSchema,
  investigationActionInputSchema,
  investigationActionOutputSchema,
  startInvestigationInputSchema,
  startInvestigationOutputSchema,
};
