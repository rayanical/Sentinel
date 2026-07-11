import { afterEach, describe, expect, test } from "bun:test";
import { signAgentToken } from "@sentinel/core";
import { ResearchError } from "../services/research";
import { createInternalResearchRoutes } from "./internal-research";

const secret = "a-secure-test-secret-that-is-long-enough";
const original = process.env.SENTINEL_AGENT_AUTH_SECRET;

afterEach(() => {
  if (original === undefined) delete process.env.SENTINEL_AGENT_AUTH_SECRET;
  else process.env.SENTINEL_AGENT_AUTH_SECRET = original;
});

async function auth(userId: string) {
  return `Bearer ${await signAgentToken(
    { audience: "sentinel-api", issuer: "sentinel-eve", userId },
    secret,
  )}`;
}

function harness(prepareError?: unknown) {
  const logs: Record<string, unknown>[] = [];
  const prepared: Record<string, unknown>[] = [];
  const progress: Record<string, unknown>[] = [];
  const app = createInternalResearchRoutes({
    createSupabase: () =>
      ({
        from: () => ({
          insert: async (value: Record<string, unknown>) => {
            logs.push(value);
            return { error: null };
          },
        }),
      }) as never,
    prepare: async (input) => {
      prepared.push(input as never);
      if (prepareError) throw prepareError;
      return {
        ...input.request,
        query: "server-generated public query",
      } as never;
    },
    notifyProgress: async (_supabase, userId, sessionId, message) => {
      progress.push({ message, sessionId, userId });
      return true;
    },
    search: async (input) => ({
      mode: input.mode,
      query: input.query,
      results: [
        {
          title: "Public source",
          url: "https://example.com/source",
          snippet: "Public evidence",
          score: 0.8,
        },
      ],
    }),
  });
  return { app, logs, prepared, progress };
}

describe("internal public research route", () => {
  test("binds trusted identity and audits no query or evidence", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness();
    const response = await h.app.request("/search", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "trusted-session",
      },
      body: JSON.stringify({
        mode: "general",
        progressMessage: "I’m checking what that EU change means for you.",
        query: "private-looking query must not enter audit",
        maxResults: 3,
        topic: "general",
      }),
    });

    expect(response.status).toBe(200);
    expect(h.prepared[0]).toMatchObject({
      sessionId: "trusted-session",
      userId: "trusted-user",
    });
    expect(h.progress).toEqual([
      {
        message: "I’m checking what that EU change means for you.",
        sessionId: "trusted-session",
        userId: "trusted-user",
      },
    ]);
    expect(h.logs[0]?.metadata).toMatchObject({
      maxResults: 3,
      mode: "general",
      resultCount: 1,
      sessionId: "trusted-session",
      topic: "general",
      progressSent: true,
    });
    expect(JSON.stringify(h.logs)).not.toMatch(
      /private-looking|server-generated|Public evidence|example\.com/,
    );
  });

  test("rejects model-selected identity", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness();
    const response = await h.app.request("/search", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        mode: "general",
        progressMessage: "I’m checking that benchmark.",
        query: "public benchmark",
        userId: "attacker",
      }),
    });
    expect(response.status).toBe(400);
    expect(h.prepared).toHaveLength(0);
    expect(JSON.stringify(h.logs)).not.toContain("attacker");
  });

  test("maps active-investigation raw search to a safe privacy failure", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness(
      new ResearchError("conflict", "private provider query details"),
    );
    const response = await h.app.request("/search", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        mode: "general",
        progressMessage: "I’m checking that safely.",
        query: "private descriptor and amount",
      }),
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "public_research_failed",
      message: "Use investigation research for private financial context",
    });
    expect(JSON.stringify(h.logs)).not.toMatch(
      /private descriptor|private provider query/,
    );
  });
});
