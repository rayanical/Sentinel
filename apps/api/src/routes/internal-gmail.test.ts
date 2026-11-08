import { afterEach, describe, expect, test } from "bun:test";
import { signAgentToken } from "@sentinel/core";
import { signSupportRecipientEvidence } from "../services/support-recipient-evidence";
import { createInternalGmailRoutes } from "./internal-gmail";

const secret = "a-secure-test-secret-that-is-long-enough";
const original = process.env.SENTINEL_AGENT_AUTH_SECRET;
afterEach(() => {
  if (original === undefined) delete process.env.SENTINEL_AGENT_AUTH_SECRET;
  else process.env.SENTINEL_AGENT_AUTH_SECRET = original;
});

async function auth(userId: string) {
  return `Bearer ${await signAgentToken({ audience: "sentinel-api", issuer: "sentinel-eve", userId }, secret)}`;
}

function harness(error?: unknown) {
  const logs: Record<string, unknown>[] = [];
  const calls: Array<{ userId: string; input: unknown }> = [];
  const app = createInternalGmailRoutes({
    createSupabase: () =>
      ({
        from: () => ({
          insert: async (value: Record<string, unknown>) => {
            logs.push(value);
            return { error: null };
          },
        }),
      }) as never,
    connect: async () =>
      ({
        provider: "gmail",
        status: "connection_required",
        connectUrl: "https://private-connect.example",
      }) as const,
    search: async (userId, input) => {
      calls.push({ userId, input });
      if (error) throw error;
      return {
        provider: "gmail",
        status: "ok",
        messages: [
          {
            messageId: "private-message-id",
            subject: "Private receipt",
            from: "private@example.com",
            to: ["user@example.com"],
            cc: [],
            labels: ["INBOX"],
            body: "The private full email body",
            attachments: [],
          },
        ],
      } as const;
    },
  });
  return { app, calls, logs };
}

describe("internal Gmail routes", () => {
  test("binds JWT identity and audits only safe query metadata", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness();
    const query = "from:private@example.com subject:Secret";
    const response = await h.app.request("/search", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "private-session",
      },
      body: JSON.stringify({ query, maxResults: 5 }),
    });
    expect(response.status).toBe(200);
    expect(h.calls[0]).toMatchObject({
      userId: "trusted-user",
      input: { query },
    });
    expect(h.logs[0]?.metadata).toMatchObject({
      operation: "search",
      status: "ok",
      resultCount: 1,
      maxResults: 5,
      queryLength: query.length,
      sessionId: "private-session",
    });
    expect(JSON.stringify(h.logs)).not.toMatch(
      /private@example|Secret|private-message|private full email|private-connect/,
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
      body: JSON.stringify({ query: "receipt", userId: "attacker" }),
    });
    expect(response.status).toBe(400);
    expect(h.calls).toHaveLength(0);
    expect(JSON.stringify(h.logs)).not.toContain("attacker");
  });

  test("sanitizes provider failures and maps rate limits", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness(
      Object.assign(new Error("private query and body"), {
        cause: { status: 429, code: "RATE_LIMITED" },
      }),
    );
    const response = await h.app.request("/search", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "private-query",
        maxResults: 10,
        includeSpamTrash: true,
      }),
    });
    expect(response.status).toBe(429);
    expect(h.logs[0]?.metadata).toMatchObject({
      failure: "rate_limited",
      maxResults: 10,
      includeSpamTrash: true,
    });
    expect(JSON.stringify(h.logs)).not.toMatch(
      /private-query|private query and body/,
    );
  });

  test("does not audit connect URLs", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const h = harness();
    const response = await h.app.request("/connect", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(response.status).toBe(200);
    expect(JSON.stringify(h.logs)).not.toContain("private-connect");
  });
});

describe("investigation Gmail drafts", () => {
  const investigationId = "33333333-3333-4333-8333-333333333333";
  const input = {
    investigationId,
    purpose: "bank_dispute",
    recipient: { kind: "user_provided", email: "disputes@bank.example" },
    subject: "Unrecognized charge review",
    body: "I do not recognize this charge. Please help me review it.",
  };
  test("checks owned case and audits no recipient or draft content", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const logs: unknown[] = [];
    const caseCalls: unknown[] = [];
    const calls: unknown[] = [];
    const app = createInternalGmailRoutes({
      createSupabase: () =>
        ({
          from: () => ({
            insert: async (row: unknown) => {
              logs.push(row);
              return { error: null };
            },
          }),
        }) as never,
      getCase: async (value) => {
        caseCalls.push(value);
        return {} as never;
      },
      draft: async (userId, value) => {
        calls.push({ userId, value });
        return { provider: "gmail", status: "created", draftId: "draft-id" };
      },
    });
    const response = await app.request("/draft", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
        "X-Eve-Session-Id": "chat-session",
      },
      body: JSON.stringify(input),
    });
    expect(response.status).toBe(200);
    expect(caseCalls[0]).toMatchObject({
      userId: "trusted-user",
      investigationId,
    });
    expect(calls[0]).toMatchObject({ userId: "trusted-user", value: input });
    expect(JSON.stringify(logs)).not.toMatch(
      /disputes@|Unrecognized charge review|Please help/,
    );
    expect(logs[0]).toMatchObject({
      metadata: {
        investigationId,
        purpose: "bank_dispute",
        status: "created",
        sessionId: "chat-session",
      },
    });
  });

  test("resolves a same-case official research recipient before creating the draft", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const logs: unknown[] = [];
    const calls: unknown[] = [];
    const evidenceToken = await signSupportRecipientEvidence({
      claims: {
        email: "disputes@bank.example",
        investigationId,
        purpose: "bank_dispute",
        sourceUrl: "https://bank.example/support/disputes",
      },
      secret,
      userId: "trusted-user",
    });
    const app = createInternalGmailRoutes({
      createSupabase: () =>
        ({
          from: () => ({
            insert: async (row: unknown) => {
              logs.push(row);
              return { error: null };
            },
          }),
        }) as never,
      getCase: async () => ({}) as never,
      draft: async (userId, value) => {
        calls.push({ userId, value });
        return { provider: "gmail", status: "created", draftId: "draft-id" };
      },
    });
    const response = await app.request("/draft", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...input,
        recipient: { kind: "research_evidence", evidenceToken },
      }),
    });

    expect(response.status).toBe(200);
    expect(calls[0]).toMatchObject({
      userId: "trusted-user",
      value: {
        investigationId,
        purpose: "bank_dispute",
        recipient: {
          kind: "user_provided",
          email: "disputes@bank.example",
        },
      },
    });
    expect(logs[0]).toMatchObject({
      metadata: { recipientSource: "research_evidence", status: "created" },
    });
    expect(JSON.stringify(logs)).not.toMatch(
      /disputes@bank|evidenceToken|Please help/,
    );
  });

  test("rejects research evidence bound to another user", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    let called = false;
    const evidenceToken = await signSupportRecipientEvidence({
      claims: {
        email: "disputes@bank.example",
        investigationId,
        purpose: "bank_dispute",
        sourceUrl: "https://bank.example/support/disputes",
      },
      secret,
      userId: "different-user",
    });
    const app = createInternalGmailRoutes({
      createSupabase: () =>
        ({ from: () => ({ insert: async () => ({ error: null }) }) }) as never,
      getCase: async () => ({}) as never,
      draft: async () => {
        called = true;
        return { provider: "gmail", status: "created", draftId: "draft-id" };
      },
    });
    const response = await app.request("/draft", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...input,
        recipient: { kind: "research_evidence", evidenceToken },
      }),
    });

    expect(response.status).toBe(400);
    expect(called).toBe(false);
  });

  test("does not create a draft for another user's case", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const { InvestigationError } = await import("../services/investigations");
    let called = false;
    const app = createInternalGmailRoutes({
      createSupabase: () =>
        ({ from: () => ({ insert: async () => ({ error: null }) }) }) as never,
      getCase: async () => {
        throw new InvestigationError("not_found", "Private case details");
      },
      draft: async () => {
        called = true;
        return { provider: "gmail", status: "created", draftId: "draft-id" };
      },
    });
    const response = await app.request("/draft", {
      method: "POST",
      headers: {
        Authorization: await auth("other-user"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });
    expect(response.status).toBe(404);
    expect(called).toBe(false);
    expect(await response.text()).not.toContain("Private case details");
  });

  test("a timed-out draft save returns an unknown outcome", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const app = createInternalGmailRoutes({
      timeoutMs: 1,
      createSupabase: () =>
        ({ from: () => ({ insert: async () => ({ error: null }) }) }) as never,
      getCase: async () => ({}) as never,
      draft: async () => new Promise(() => {}),
    });
    const response = await app.request("/draft", {
      method: "POST",
      headers: {
        Authorization: await auth("trusted-user"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    });
    expect(await response.json()).toEqual({
      provider: "gmail",
      status: "unknown",
    });
  });
});
