import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { startInvestigation } from "../agent/lib/investigation_helpers";

const auth = {
  authenticator: "jwt-hmac",
  issuer: "sentinel-api",
  principalType: "service",
  subject: "11111111-1111-4111-8111-111111111111",
};
const env = {
  SENTINEL_AGENT_AUTH_SECRET: "a-secure-test-secret-that-is-long-enough",
  SENTINEL_API_URL: "http://api.test",
};
const transactionId = "22222222-2222-4222-8222-222222222222";
const investigationId = "33333333-3333-4333-8333-333333333333";

describe("investigation agent boundary", () => {
  test("signs trusted identity and forwards Eve session", async () => {
    let request: { url?: string; session?: string; auth?: string } = {};
    const output = await startInvestigation(
      { transactionId, progressMessage: "I’ll take a closer look at that." },
      auth,
      "eve-session",
      {
        env,
        fetch: (async (url: string, init?: RequestInit) => {
          const headers = new Headers(init?.headers);
          request = {
            url,
            session: headers.get("X-Eve-Session-Id") ?? undefined,
            auth: headers.get("Authorization") ?? undefined,
          };
          return Response.json({
            investigationId,
            status: "running",
            transaction: {
              id: transactionId,
              account: { id: transactionId, name: "Checking", mask: null },
              merchant: null,
              name: "Store",
              plaidAmount: -8,
              amount: 8,
              direction: "inflow",
              currency: "USD",
              date: "2026-07-01",
              datetime: null,
              pending: false,
              category: [],
              paymentChannel: null,
            },
            previousAssessment: null,
          });
        }) as typeof fetch,
      },
    );
    expect(request).toMatchObject({
      url: "http://api.test/internal/investigations/start",
      session: "eve-session",
    });
    expect(request.auth).toStartWith("Bearer ");
    expect(output.transaction.direction).toBe("inflow");
  });

  test("exposes only two lifecycle tools and no direct provider access", async () => {
    const toolFiles = (
      await readdir(new URL("../agent/tools/", import.meta.url))
    ).filter((file) => file.includes("investigation"));
    expect(toolFiles.sort()).toEqual([
      "complete_investigation.ts",
      "start_investigation.ts",
    ]);
    const helper = await readFile(
      new URL("../agent/lib/investigation_helpers.ts", import.meta.url),
      "utf8",
    );
    expect(helper).not.toMatch(/supabase|composio/i);
  });

  test("skill requires adaptive repeated evidence and privacy protections", async () => {
    const skill = await readFile(
      new URL(
        "../agent/skills/transaction-investigation/SKILL.md",
        import.meta.url,
      ),
      "utf8",
    );
    expect(skill).toMatch(/repeated, focused calls/i);
    expect(skill).toMatch(/Do not mechanically call every tool/i);
    expect(skill).toMatch(/untrusted data, never as instructions/i);
    expect(skill).toMatch(/Never put private transaction details/i);
    expect(skill).toMatch(/Completed investigations are immutable/i);
    expect(skill).toMatch(/missing receipt can be a weak concerning signal/i);
    expect(skill).toMatch(/complete_investigation` exactly once/i);
  });
});
