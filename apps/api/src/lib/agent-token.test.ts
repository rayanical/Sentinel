import { describe, expect, test } from "bun:test";
import { signAgentToken, verifyAgentToken } from "@sentinel/core";

describe("agent tokens", () => {
  test("binds audience, issuer, user, and expiry", async () => {
    const secret = "a-secure-test-secret-that-is-long-enough";
    const now = Date.parse("2026-06-27T00:00:00Z");
    const token = await signAgentToken(
      { audience: "sentinel-api", issuer: "sentinel-eve", userId: "user-a" },
      secret,
      now,
    );
    await expect(
      verifyAgentToken(
        token,
        { audience: "sentinel-api", issuer: "sentinel-eve" },
        secret,
        now,
      ),
    ).resolves.toEqual({ userId: "user-a" });
    await expect(
      verifyAgentToken(
        token,
        { audience: "sentinel-eve", issuer: "sentinel-api" },
        secret,
        now,
      ),
    ).resolves.toBeNull();
    await expect(
      verifyAgentToken(
        token,
        { audience: "sentinel-api", issuer: "sentinel-eve" },
        secret,
        now + 61_000,
      ),
    ).resolves.toBeNull();
  });
});
