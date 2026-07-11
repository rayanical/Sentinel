import { parseServerEnv } from "@sentinel/config";
import {
  type AgentSessionAuth,
  getAuthenticatedUserId,
  signAgentToken,
} from "@sentinel/core";
import {
  type PublicResearchInput,
  publicResearchInputSchema,
  publicResearchOutputSchema,
} from "@sentinel/schemas";

type RuntimeEnv = Record<string, string | undefined>;

export async function searchPublicResearch(
  input: PublicResearchInput,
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
  const request = publicResearchInputSchema.parse(input);
  const response = await (dependencies?.fetch ?? fetch)(
    `${env.SENTINEL_API_URL}/internal/research/search`,
    {
      body: JSON.stringify(request),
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
    throw new Error(result.message ?? "Public research is unavailable");
  }
  return publicResearchOutputSchema.parse(await response.json());
}

function runtimeEnv() {
  return (globalThis as { process?: { env: RuntimeEnv } }).process?.env ?? {};
}
