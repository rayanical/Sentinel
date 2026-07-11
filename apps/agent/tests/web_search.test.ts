import { describe, expect, test } from "bun:test";
import { publicResearchInputSchema } from "@sentinel/schemas";
import { searchPublicResearch } from "../agent/lib/research_helpers";

const userId = "00000000-0000-4000-8000-000000000001";
const auth = {
  authenticator: "jwt-hmac",
  issuer: "sentinel-api",
  principalType: "service",
  subject: userId,
};
const secret = "a-secure-test-secret-that-is-long-enough";

describe("thin public research tool", () => {
  test("posts validated input to Hono with trusted identity and session", async () => {
    let request: Request | undefined;
    const output = await searchPublicResearch(
      {
        mode: "general",
        progressMessage: "I’m checking that benchmark.",
        query: "US household spending benchmark",
        topic: "finance",
        maxResults: 3,
      },
      auth,
      "eve-session",
      {
        env: {
          SENTINEL_AGENT_AUTH_SECRET: secret,
          SENTINEL_API_URL: "http://sentinel-api.test",
        },
        fetch: async (input, init) => {
          request = new Request(input, init);
          return Response.json({
            mode: "general",
            query: "US household spending benchmark",
            results: [],
          });
        },
      },
    );

    expect(request?.url).toBe(
      "http://sentinel-api.test/internal/research/search",
    );
    expect(request?.headers.get("X-Eve-Session-Id")).toBe("eve-session");
    expect(request?.headers.get("Authorization")).toStartWith("Bearer ");
    expect(await request?.json()).toEqual({
      maxResults: 3,
      mode: "general",
      progressMessage: "I’m checking that benchmark.",
      query: "US household spending benchmark",
      topic: "finance",
    });
    expect(output.results).toEqual([]);
  });

  test("requires investigation mode to use a bounded objective", () => {
    expect(
      publicResearchInputSchema.safeParse({
        investigationId: crypto.randomUUID(),
        mode: "investigation",
        objective: "merchant_legitimacy",
      }).success,
    ).toBeTrue();
    expect(
      publicResearchInputSchema.safeParse({
        investigationId: crypto.randomUUID(),
        mode: "investigation",
        objective: "search this private descriptor and amount",
      }).success,
    ).toBeFalse();
  });

  test("contains no Tavily provider import or API key access", async () => {
    const tool = await Bun.file(
      new URL("../agent/tools/web_search.ts", import.meta.url),
    ).text();
    const helper = await Bun.file(
      new URL("../agent/lib/research_helpers.ts", import.meta.url),
    ).text();
    expect(tool + helper).not.toMatch(/@tavily|TAVILY_API_KEY/);
  });
});
