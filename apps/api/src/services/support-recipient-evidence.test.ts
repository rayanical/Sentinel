import { describe, expect, test } from "bun:test";
import {
  signSupportRecipientEvidence,
  verifySupportRecipientEvidence,
} from "./support-recipient-evidence";

const secret = "a-secure-test-secret-that-is-long-enough";
const now = new Date("2026-11-08T12:00:00.000Z");
const scope = {
  investigationId: "33333333-3333-4333-8333-333333333333",
  purpose: "bank_dispute" as const,
  userId: "trusted-user",
};

async function token() {
  return signSupportRecipientEvidence({
    claims: {
      email: "disputes@bank.example",
      investigationId: scope.investigationId,
      purpose: scope.purpose,
      sourceUrl: "https://bank.example/support/disputes",
    },
    secret,
    userId: scope.userId,
    now,
  });
}

describe("support recipient evidence", () => {
  test("returns the researched address only for its bound user, case, and purpose", async () => {
    const evidenceToken = await token();
    const result = await verifySupportRecipientEvidence({
      expected: scope,
      secret,
      token: evidenceToken,
      now,
    });

    expect(result).toMatchObject({
      email: "disputes@bank.example",
    });
    expect(evidenceToken.length).toBeLessThan(200);
    await expect(
      verifySupportRecipientEvidence({
        expected: { ...scope, userId: "another-user" },
        secret,
        token: evidenceToken,
        now,
      }),
    ).resolves.toBeNull();
    await expect(
      verifySupportRecipientEvidence({
        expected: {
          ...scope,
          investigationId: "44444444-4444-4444-8444-444444444444",
        },
        secret,
        token: evidenceToken,
        now,
      }),
    ).resolves.toBeNull();
    await expect(
      verifySupportRecipientEvidence({
        expected: { ...scope, purpose: "refund_request" },
        secret,
        token: evidenceToken,
        now,
      }),
    ).resolves.toBeNull();
  });

  test("expires evidence after fifteen minutes", async () => {
    const evidenceToken = await token();
    await expect(
      verifySupportRecipientEvidence({
        expected: scope,
        secret,
        token: evidenceToken,
        now: new Date(now.getTime() + 16 * 60_000),
      }),
    ).resolves.toBeNull();
  });

  test("accepts whitespace inserted in a signed token but rejects changed data", async () => {
    const evidenceToken = await token();
    const spaced = `${evidenceToken.slice(0, 30)} \n${evidenceToken.slice(30)}`;
    await expect(
      verifySupportRecipientEvidence({
        expected: scope,
        secret,
        token: spaced,
        now,
      }),
    ).resolves.toMatchObject({ email: "disputes@bank.example" });
    const tampered = `${evidenceToken.slice(0, 30)}X${evidenceToken.slice(31)}`;
    await expect(
      verifySupportRecipientEvidence({
        expected: scope,
        secret,
        token: tampered,
        now,
      }),
    ).resolves.toBeNull();
  });
});
