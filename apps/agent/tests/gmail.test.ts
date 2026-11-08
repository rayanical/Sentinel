import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { connectGmail, searchGmail } from "../agent/lib/gmail_helpers";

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

describe("thin Gmail tools", () => {
  test("signs identity and forwards bounded validated search", async () => {
    let call: { url?: string; body?: string; authorization?: string } = {};
    const output = await searchGmail(
      { query: "from:store", maxResults: 10 },
      auth,
      "session-private",
      {
        env,
        fetch: (async (url: string, init?: RequestInit) => {
          call = {
            url,
            body: String(init?.body),
            authorization:
              new Headers(init?.headers).get("Authorization") ?? undefined,
          };
          return Response.json({
            provider: "gmail",
            status: "ok",
            messages: [],
          });
        }) as typeof fetch,
      },
    );
    expect(call.url).toBe("http://api.test/internal/gmail/search");
    expect(call.authorization).toStartWith("Bearer ");
    expect(JSON.parse(call.body ?? "{}")).toEqual({
      query: "from:store",
      maxResults: 10,
      includeSpamTrash: false,
    });
    expect(output.messages).toEqual([]);
  });

  test("connects only through Hono", async () => {
    const output = await connectGmail(auth, "session", {
      env,
      fetch: (async () =>
        Response.json({
          provider: "gmail",
          status: "connected",
        })) as typeof fetch,
    });
    expect(output.status).toBe("connected");
  });

  test("has no Composio import and exposes draft creation without sending", async () => {
    const helper = await readFile(
      new URL("../agent/lib/gmail_helpers.ts", import.meta.url),
      "utf8",
    );
    expect(helper).not.toMatch(/composio/i);
    const files = (
      await readdir(new URL("../agent/tools/", import.meta.url))
    ).filter((file) => file.includes("gmail"));
    expect(files.sort()).toEqual([
      "connect_gmail.ts",
      "create_gmail_draft.ts",
      "search_gmail.ts",
    ]);
    expect(files.join(" ")).not.toMatch(/send|reply|delete|label|forward/i);
  });
});

test("draft creation stays behind Hono and carries exact case plus recipient provenance", async () => {
  const { createGmailDraft } = await import("../agent/lib/gmail_helpers");
  let call: { url?: string; body?: unknown; auth?: string } = {};
  const input = {
    investigationId: "33333333-3333-4333-8333-333333333333",
    purpose: "refund_request" as const,
    recipient: {
      kind: "gmail_evidence" as const,
      messageId: "receipt-id",
      email: "support@store.example",
    },
    subject: "Refund request",
    body: "Please review my duplicate charge.",
  };
  const output = await createGmailDraft(input, auth, "chat", {
    env,
    fetch: (async (url: string, init?: RequestInit) => {
      call = {
        url,
        body: JSON.parse(String(init?.body)),
        auth: new Headers(init?.headers).get("Authorization") ?? undefined,
      };
      return Response.json({
        provider: "gmail",
        status: "created",
        draftId: "draft-id",
      });
    }) as typeof fetch,
  });
  expect(call.url).toBe("http://api.test/internal/gmail/draft");
  expect(call.auth).toStartWith("Bearer ");
  expect(call.body).toEqual(input);
  expect(output).toMatchObject({ status: "created", draftId: "draft-id" });
});
