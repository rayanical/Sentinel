import { describe, expect, test } from "bun:test";
import { ApiError } from "./api";
import { shouldRetryQuery } from "./query-client";
import { setupQueryKeys } from "./setup-queries";

describe("Sentinel Query policy", () => {
  test("never retries client, authentication, or validation failures", () => {
    expect(shouldRetryQuery(0, new ApiError("Unauthorized", 401))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError("Invalid timezone", 400))).toBe(
      false,
    );
  });

  test("retries a transient failure once", () => {
    expect(shouldRetryQuery(0, new ApiError("Unavailable", 503))).toBe(true);
    expect(shouldRetryQuery(1, new ApiError("Unavailable", 503))).toBe(false);
  });

  test("scopes cache keys by user without storing access tokens", () => {
    const userId = "user-123";
    const accessToken = "secret-access-token";
    const keys = [
      setupQueryKeys.plaidItems(userId),
      setupQueryKeys.profile(userId),
    ];

    expect(keys.every((key) => key.includes(userId))).toBe(true);
    expect(JSON.stringify(keys)).not.toContain(accessToken);
  });
});
