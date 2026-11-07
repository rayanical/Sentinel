import { describe, expect, test } from "bun:test";
import { signAgentToken } from "@sentinel/core";
import { jwtHmac } from "eve/channels/auth";
import { sentinelTelegramAuth } from "../agent/lib/telegram_auth";
import memory from "../agent/memory/supermemory";

describe("Sentinel memory scope", () => {
  test("shares memory across Telegram and API sessions for one user", async () => {
    const userId = "10000000-0000-4000-8000-000000000001";
    const secret = "synthetic-signing-secret-for-scope-test";
    const token = await signAgentToken(
      { audience: "sentinel-eve", issuer: "sentinel-api", userId },
      secret,
    );
    const apiAuth = await jwtHmac({
      algorithm: "HS256",
      audiences: ["sentinel-eve"],
      issuer: "sentinel-api",
      secret,
    })(
      new Request("http://localhost", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const scope = (auth: unknown) =>
      memory.scope({ session: { auth: { current: auth } } } as never);

    expect(await scope(sentinelTelegramAuth(userId))).toBe(userId);
    expect(await scope(apiAuth)).toBe(userId);
    expect(await scope(null)).toBeNull();
    expect(await scope(sentinelTelegramAuth("not-a-user-id"))).toBeNull();
  });
});
