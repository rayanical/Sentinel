import { parseServerEnv } from "@sentinel/config";
import {
  type AgentSessionAuth,
  getAuthenticatedUserId,
  signAgentToken,
} from "@sentinel/core";
import {
  connectGoogleCalendarInputSchema,
  connectGoogleCalendarOutputSchema,
  type ListCalendarEventsInput,
  listCalendarEventsInputSchema,
  listCalendarEventsOutputSchema,
} from "@sentinel/schemas";

type RuntimeEnv = Record<string, string | undefined>;

function runtimeEnv() {
  return (globalThis as { process?: { env: RuntimeEnv } }).process?.env ?? {};
}

async function callCalendarApi(
  path: "connect" | "events",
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
    `${env.SENTINEL_API_URL}/internal/calendar/${path}`,
    {
      body: JSON.stringify(body),
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Eve-Session-Id": sessionId,
      },
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) {
    const result = (await response.json().catch(() => ({}))) as {
      message?: string;
    };
    throw new Error(
      result.message ?? "Google Calendar is temporarily unavailable",
    );
  }
  return response.json();
}

export async function connectGoogleCalendar(
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  return connectGoogleCalendarOutputSchema.parse(
    await callCalendarApi("connect", {}, auth, sessionId, dependencies),
  );
}

export async function listCalendarEvents(
  input: ListCalendarEventsInput,
  auth: AgentSessionAuth | null | undefined,
  sessionId: string,
  dependencies?: { env?: RuntimeEnv; fetch?: typeof fetch },
) {
  const parsed = listCalendarEventsInputSchema.parse(input);
  return listCalendarEventsOutputSchema.parse(
    await callCalendarApi("events", parsed, auth, sessionId, dependencies),
  );
}

export {
  connectGoogleCalendarInputSchema,
  connectGoogleCalendarOutputSchema,
  listCalendarEventsInputSchema,
  listCalendarEventsOutputSchema,
};
