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

  test("has no Composio import and exposes no Gmail writes", async () => {
    const helper = await readFile(
      new URL("../agent/lib/gmail_helpers.ts", import.meta.url),
      "utf8",
    );
    expect(helper).not.toMatch(/composio/i);
    const files = (
      await readdir(new URL("../agent/tools/", import.meta.url))
    ).filter((file) => file.includes("gmail"));
    expect(files.sort()).toEqual(["connect_gmail.ts", "search_gmail.ts"]);
    expect(files.join(" ")).not.toMatch(
      /send|reply|draft|delete|label|forward/i,
    );
  });
});
