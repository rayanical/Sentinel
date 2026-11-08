import { afterEach, describe, expect, test } from "bun:test";
import { signAgentToken } from "@sentinel/core";
import proactive from "../agent/channels/proactive";

const previousSecret = process.env.SENTINEL_AGENT_AUTH_SECRET;
const secret = "test-secret-for-proactive-alerts";
const userId = "10000000-0000-4000-8000-000000000001";
const investigationId = "20000000-0000-4000-8000-000000000001";
const jobId = "30000000-0000-4000-8000-000000000001";
const result = {
  assessment: "concerning",
  confidence: "medium",
  evidence: [
    {
      source: "transaction",
      signal: "concerning",
      strength: "moderate",
      fact: "Unfamiliar location",
      rationale: "The location conflicts with travel context.",
    },
  ],
  sourceCoverage: ["transaction", "gmail", "calendar", "web"].map((source) => ({
    source,
    status: "queried",
    rationale: "Checked",
  })),
  contradictions: [],
  missingEvidence: [],
  summary: "The location is unfamiliar.",
  recommendedNextStep: "Ask the user to confirm.",
};

afterEach(() => {
  if (previousSecret === undefined)
    delete process.env.SENTINEL_AGENT_AUTH_SECRET;
  else process.env.SENTINEL_AGENT_AUTH_SECRET = previousSecret;
});

describe("proactive Telegram channel", () => {
  test("requires a trusted Sentinel token", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const route = proactive.routes[0];
    if (!route || route.transport === "websocket")
      throw new Error("Missing route");
    const response = await route.handler(
      new Request("http://local/internal/telegram/alert", { method: "POST" }),
      {} as never,
    );
    expect(response.status).toBe(401);
  });

  test("delivers one alert with its persisted case in the same chat session", async () => {
    process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
    const token = await signAgentToken(
      { audience: "sentinel-eve", issuer: "sentinel-api", userId },
      secret,
    );
    const route = proactive.routes[0];
    if (!route || route.transport === "websocket")
      throw new Error("Missing route");
    let calls = 0;
    let target: unknown;
    let options:
      | {
          auth: { subject?: string };
          context: string[];
          idempotencyKey: string;
        }
      | undefined;
    const response = await route.handler(
      new Request("http://local/internal/telegram/alert", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          chatId: 42,
          investigationId,
          deliveryId: jobId,
          deliveryKind: "proactive",
          transactionId: "40000000-0000-4000-8000-000000000001",
          message: "This charge looks unusual.",
          result,
        }),
      }),
      {
        to(_channel: unknown, input: unknown) {
          target = input;
          return {
            async send(
              _message: string,
              inputOptions: NonNullable<typeof options>,
            ) {
              calls += 1;
              options = inputOptions;
              return {
                async result() {
                  return {
                    status: "completed",
                    reply: "This charge looks unusual.",
                  };
                },
              };
            },
          };
        },
      } as never,
    );
    expect(response.status).toBe(200);
    expect(calls).toBe(1);
    expect(target).toEqual({ chatId: 42 });
    expect(options?.auth.subject).toBe(userId);
    expect(options?.context[0]).toContain(investigationId);
    expect(options?.context[0]).toContain("Unfamiliar location");
    expect(options?.idempotencyKey).toBe(`proactive:${jobId}`);
  });
});
