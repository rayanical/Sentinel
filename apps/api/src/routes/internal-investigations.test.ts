import { afterEach, describe, expect, test } from "bun:test";
import { signAgentToken } from "@sentinel/core";
import { InvestigationError } from "../services/investigations";
import { createInternalInvestigationRoutes } from "./internal-investigations";

const secret = "a-secure-test-secret-that-is-long-enough";
const original = process.env.SENTINEL_AGENT_AUTH_SECRET;
afterEach(() => {
  if (original === undefined) delete process.env.SENTINEL_AGENT_AUTH_SECRET;
  else process.env.SENTINEL_AGENT_AUTH_SECRET = original;
});
async function auth(userId: string) {
  return `Bearer ${await signAgentToken({ audience: "sentinel-api", issuer: "sentinel-eve", userId }, secret)}`;
}

const transactionId = "11111111-1111-4111-8111-111111111111";
const investigationId = "22222222-2222-4222-8222-222222222222";
const result = {
  assessment: "needs_user_confirmation" as const,
  confidence: "medium" as const,
  evidence: [
    {
      source: "gmail" as const,
      signal: "reassuring" as const,
      strength: "strong" as const,
      fact: "PRIVATE FACT",
      rationale: "PRIVATE RATIONALE",
      sourceReference: "PRIVATE REF",
    },
  ],
  sourceCoverage: [
    {
      source: "transaction" as const,
      status: "queried" as const,
      rationale: "Reviewed.",
    },
    {
      source: "gmail" as const,
      status: "queried" as const,
      rationale: "Searched.",
    },
    {
      source: "calendar" as const,
      status: "not_relevant" as const,
      rationale: "Not needed.",
    },
    {
      source: "web" as const,
      status: "not_relevant" as const,
      rationale: "Not needed.",
    },
  ],
  contradictions: ["PRIVATE CONTRADICTION"],
  missingEvidence: ["PRIVATE MISSING"],
  summary: "PRIVATE SUMMARY",
  recommendedNextStep: "PRIVATE ACTION",
};

function harness(options?: { startError?: Error; completeError?: Error }) {
  const logs: Record<string, unknown>[] = [];
  const calls: Record<string, unknown>[] = [];
  const notifications: Record<string, unknown>[] = [];
  const app = createInternalInvestigationRoutes({
    createSupabase: () =>
      ({
        from: () => ({
          insert: async (value: Record<string, unknown>) => {
            logs.push(value);
            return { error: null };
          },
        }),
      }) as never,
    start: async (input) => {
      calls.push(input);
      if (options?.startError) throw options.startError;
      return {
        investigationId,
        status: "running",
        transaction: {
          id: transactionId,
          account: { id: transactionId, name: "Checking", mask: "1234" },
          merchant: "PRIVATE MERCHANT",
          name: "PRIVATE NAME",
          plaidAmount: 12,
          amount: 12,
          direction: "outflow",
          currency: "USD",
          postedDate: "2026-07-01",
          postedDatetime: null,
          authorizedDate: null,
          authorizedDatetime: null,
          pending: false,
          category: [],
          paymentChannel: null,
        },
        result: null,
        previousAssessment: null,
        evidenceRequirements: { calendar: false },
      } as const;
    },
    complete: async (input) => {
      calls.push(input);
      if (options?.completeError) throw options.completeError;
      return { investigationId, status: "needs_user", result } as const;
    },
    notifyStarted: async (_supabase, userId, sessionId, progressMessage) => {
      notifications.push({ progressMessage, sessionId, userId });
      return true;
    },
  });
  return { app, calls, logs, notifications };
}

describe("internal investigation routes", () => {
  test("sends a trusted progress update after an investigation starts", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness();
    const response = await h.app.request("/start", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "telegram-session",
      },
      body: JSON.stringify({
        transactionId,
        progressMessage: "Give me a moment — I’m checking this one.",
      }),
    });

    expect(response.status).toBe(200);
    expect(h.notifications).toEqual([
      {
        progressMessage: "Give me a moment — I’m checking this one.",
        sessionId: "telegram-session",
        userId: "trusted-user",
      },
    ]);
    expect(h.logs[1]).toMatchObject({
      action: "agent.investigation.progress_sent",
      metadata: { operation: "progress", sent: true },
    });
    expect(JSON.stringify(h.logs[1])).not.toContain(
      "Give me a moment — I’m checking this one.",
    );
  });

  test("keeps progress silent for a fresh proactive Eve session", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const logs: Record<string, unknown>[] = [];
    const threadQuery = {
      select: () => threadQuery,
      eq: () => threadQuery,
      contains: () => threadQuery,
      limit: () => threadQuery,
      maybeSingle: async () => ({ data: null, error: null }),
    };
    const app = createInternalInvestigationRoutes({
      createSupabase: () =>
        ({
          from: (table: string) =>
            table === "conversation_threads"
              ? threadQuery
              : {
                  insert: async (value: Record<string, unknown>) => {
                    logs.push(value);
                    return { error: null };
                  },
                },
        }) as never,
      start: async () => ({
        investigationId,
        status: "running",
        transaction: {
          id: transactionId,
          account: { id: transactionId, name: "Checking", mask: "1234" },
          merchant: "Merchant",
          name: "Merchant",
          plaidAmount: 12,
          amount: 12,
          direction: "outflow",
          currency: "USD",
          postedDate: "2026-07-01",
          postedDatetime: null,
          authorizedDate: null,
          authorizedDatetime: null,
          pending: false,
          category: [],
          paymentChannel: null,
        },
        result: null,
        previousAssessment: null,
        evidenceRequirements: { calendar: false },
      }),
    });

    const response = await app.request("/start", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "fresh-proactive-session",
      },
      body: JSON.stringify({
        transactionId,
        progressMessage: "This should stay silent.",
      }),
    });

    expect(response.status).toBe(200);
    expect(logs[1]).toMatchObject({
      action: "agent.investigation.progress_sent",
      metadata: { sent: false },
    });
  });

  test("binds trusted identity and never audits private evidence", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness();
    const response = await h.app.request("/complete", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "eve-session",
      },
      body: JSON.stringify({ investigationId, result }),
    });
    expect(response.status).toBe(200);
    expect(h.calls[0]).toMatchObject({ userId: "trusted-user" });
    expect(h.logs[0]?.metadata).toMatchObject({
      operation: "complete",
      assessment: "needs_user_confirmation",
      confidence: "medium",
      sourceCounts: { gmail: 1 },
      sessionId: "eve-session",
    });
    expect(JSON.stringify(h.logs)).not.toMatch(/PRIVATE|MERCHANT|ACTION/);
  });

  test("rejects model-selected user and database fields", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness();
    const response = await h.app.request("/start", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        transactionId,
        progressMessage: "I’m checking that now.",
        userId: "attacker",
        status: "completed",
      }),
    });
    expect(response.status).toBe(400);
    expect(h.calls).toHaveLength(0);
    expect(JSON.stringify(h.logs)).not.toContain("attacker");
  });

  test("maps ownership and state failures safely", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const missing = harness({
      startError: new InvestigationError("not_found", "private"),
    });
    const startResponse = await missing.app.request("/start", {
      method: "POST",
      headers: {
        Authorization: await auth("user"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        transactionId,
        progressMessage: "I’m checking that now.",
      }),
    });
    expect(startResponse.status).toBe(404);
    const conflict = harness({
      completeError: new InvestigationError("conflict", "private"),
    });
    const completeResponse = await conflict.app.request("/complete", {
      method: "POST",
      headers: {
        Authorization: await auth("user"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ investigationId, result }),
    });
    expect(completeResponse.status).toBe(409);
    expect(JSON.stringify([...missing.logs, ...conflict.logs])).not.toContain(
      "private",
    );
  });
});

describe("case context and response routes", () => {
  test("binds fresh-session case reads and responses to JWT identity", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const calls: unknown[] = [];
    const logs: unknown[] = [];
    const app = createInternalInvestigationRoutes({
      createSupabase: () =>
        ({
          from: () => ({
            insert: async (row: unknown) => {
              logs.push(row);
              return { error: null };
            },
          }),
        }) as never,
      find: async (input) => {
        calls.push({
          operation: "find",
          userId: input.userId,
          query: input.query,
        });
        return { cases: [], nextBefore: null };
      },
      act: async (input) => {
        calls.push({
          operation: "action",
          userId: input.userId,
          command: input.command,
          sessionId: input.sessionId,
        });
        return { kind: "recorded", context: {} as never };
      },
    });
    const headers = {
      Authorization: await auth("trusted-user"),
      "Content-Type": "application/json",
      "X-Eve-Session-Id": "fresh-session",
    };
    const found = await app.request("/contexts", {
      method: "POST",
      headers,
      body: JSON.stringify({ selector: { kind: "recent_alerts", limit: 5 } }),
    });
    const responded = await app.request("/action", {
      method: "POST",
      headers,
      body: JSON.stringify({
        investigationId,
        action: { kind: "unrecognized" },
      }),
    });
    expect(found.status).toBe(200);
    expect(responded.status).toBe(200);
    expect(calls).toEqual([
      {
        operation: "find",
        userId: "trusted-user",
        query: { selector: { kind: "recent_alerts", limit: 5 } },
      },
      {
        operation: "action",
        userId: "trusted-user",
        command: { investigationId, action: { kind: "unrecognized" } },
        sessionId: "fresh-session",
      },
    ]);
    expect(logs[1]).toMatchObject({
      action: "agent.investigation.action_recorded",
      entity_id: investigationId,
      user_id: "trusted-user",
      metadata: { kind: "unrecognized" },
    });
    const rejected = await app.request("/action", {
      method: "POST",
      headers,
      body: JSON.stringify({
        investigationId,
        action: { kind: "recognized" },
        userId: "attacker",
      }),
    });
    expect(rejected.status).toBe(400);
    expect(calls).toHaveLength(2);
  });
});
