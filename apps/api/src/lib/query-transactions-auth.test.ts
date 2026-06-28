import { describe, expect, test } from "bun:test";
import { getAuthenticatedUserId } from "../../../agent/agent/tools/query_transactions";

describe("query_transactions identity", () => {
  test("uses the verified JWT subject as the Supabase user ID", () => {
    const userId = "10000000-0000-4000-8000-000000000001";

    expect(
      getAuthenticatedUserId({
        authenticator: "jwt-hmac",
        issuer: "sentinel-api",
        principalType: "service",
        subject: userId,
      }),
    ).toBe(userId);
  });

  test("rejects local, malformed, and unexpected service identities", () => {
    expect(() =>
      getAuthenticatedUserId({
        authenticator: "local-dev",
        principalType: "local-dev",
      }),
    ).toThrow("authenticated user");
    expect(() =>
      getAuthenticatedUserId({
        authenticator: "jwt-hmac",
        issuer: "other-service",
        principalType: "service",
        subject: "not-a-user-id",
      }),
    ).toThrow("authenticated user");
  });
});
