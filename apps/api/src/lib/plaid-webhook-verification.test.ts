import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import type { PlaidApi } from "plaid";
import { verifyPlaidWebhook } from "./plaid-webhook-verification";

describe("verifyPlaidWebhook", () => {
  test("accepts a fresh ES256 signature over the exact raw body", async () => {
    const fixture = await createFixture();
    const result = await verifyPlaidWebhook(fixture);

    expect(result.bodySha256).toBe(fixture.bodySha256);
  });

  test("rejects a signed hash for different body bytes", async () => {
    const fixture = await createFixture();

    await expect(
      verifyPlaidWebhook({
        ...fixture,
        rawBody: new TextEncoder().encode('{"changed":true}'),
      }),
    ).rejects.toEqual(
      expect.objectContaining({
        code: "body_hash_mismatch",
      }),
    );
  });

  test("rejects a webhook older than five minutes", async () => {
    const now = 1_800_000_000;
    const fixture = await createFixture({ iat: now - 301, now });

    await expect(verifyPlaidWebhook(fixture)).rejects.toEqual(
      expect.objectContaining({
        code: "stale_webhook",
      }),
    );
  });

  test("coalesces an exact retry of the same signed delivery", async () => {
    const now = 1_800_000_000;
    const first = await createFixture({ iat: now, now });
    const firstResult = await verifyPlaidWebhook(first);
    const secondResult = await verifyPlaidWebhook(first);

    expect(firstResult.eventKey).toBe(secondResult.eventKey);
  });

  test("keeps distinct signed deliveries with identical bodies", async () => {
    const now = 1_800_000_000;
    const first = await createFixture({ iat: now, now });
    const second = await createFixture({ iat: now + 10, now: now + 10 });
    const firstResult = await verifyPlaidWebhook(first);
    const secondResult = await verifyPlaidWebhook(second);

    expect(firstResult.eventKey).not.toBe(secondResult.eventKey);
  });
});

async function createFixture(input: { iat?: number; now?: number } = {}) {
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const kid = crypto.randomUUID();
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const publicJwk = await exportJWK(publicKey);
  const rawBody = new TextEncoder().encode(
    '{"webhook_type":"TRANSACTIONS","webhook_code":"SYNC_UPDATES_AVAILABLE"}',
  );
  const bodySha256 = createHash("sha256").update(rawBody).digest("hex");
  const token = await new SignJWT({ request_body_sha256: bodySha256 })
    .setProtectedHeader({ alg: "ES256", kid })
    .setIssuedAt(input.iat ?? now)
    .sign(privateKey);
  const key = {
    ...publicJwk,
    alg: "ES256",
    created_at: now - 60,
    expired_at: null,
    kid,
    use: "sig",
  };
  const plaid = {
    webhookVerificationKeyGet: async () => ({
      data: { key, request_id: "verification-request" },
    }),
  } as unknown as Pick<PlaidApi, "webhookVerificationKeyGet">;

  return { bodySha256, now, plaid, rawBody, token };
}
