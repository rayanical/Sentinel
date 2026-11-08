import { parseServerEnv } from "@sentinel/config";
import {
  type AgentSessionAuth,
  getAuthenticatedUserId,
  signAgentToken,
} from "@sentinel/core";
import {
  type CreateGmailDraftInput,
  connectGmailInputSchema,
  connectGmailOutputSchema,
  createGmailDraftInputSchema,
  createGmailDraftOutputSchema,
  type SearchGmailInput,
  searchGmailInputSchema,
  searchGmailOutputSchema,
} from "@sentinel/schemas";

type RuntimeEnv = Record<string, string | undefined>;
function runtimeEnv() {
  return (globalThis as { process?: { env: RuntimeEnv } }).process?.env ?? {};
}

async function callGmailApi(
  path: "connect" | "search" | "draft",
  body: unknown,
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  const userId = getAuthenticatedUserId(auth);
  const env = parseServerEnv(dependencies?.env ?? runtimeEnv());
  if (!env.SENTINEL_AGENT_AUTH_SECRET)
    throw new Error("Agent API authentication is not configured");
  const token = await signAgentToken(
    { audience: "sentinel-api", issuer: "sentinel-eve", userId },
    env.SENTINEL_AGENT_AUTH_SECRET,
  );
  const response = await (dependencies?.fetch ?? fetch)(
    `${env.SENTINEL_API_URL}/internal/gmail/${path}`,
    {
      body: JSON.stringify(body),
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Eve-Session-Id": sessionId,
      },
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(path === "draft" ? 30_000 : 12_000),
    },
  );
  if (!response.ok) {
    const result = (await response.json().catch(() => ({}))) as {
      message?: string;
    };
    throw new Error(result.message ?? "Gmail is temporarily unavailable");
  }
  return response.json();
}

export async function connectGmail(
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  return connectGmailOutputSchema.parse(
    await callGmailApi("connect", {}, auth, sessionId, dependencies),
  );
}

export async function searchGmail(
  input: SearchGmailInput,
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  const parsed = searchGmailInputSchema.parse(input);
  return searchGmailOutputSchema.parse(
    await callGmailApi("search", parsed, auth, sessionId, dependencies),
  );
}

export async function createGmailDraft(
  input: CreateGmailDraftInput,
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  const parsed = createGmailDraftInputSchema.parse(input);
  return createGmailDraftOutputSchema.parse(
    await callGmailApi("draft", parsed, auth, sessionId, dependencies),
  );
}

export {
  connectGmailInputSchema,
  connectGmailOutputSchema,
  createGmailDraftInputSchema,
  createGmailDraftOutputSchema,
  searchGmailInputSchema,
  searchGmailOutputSchema,
};
