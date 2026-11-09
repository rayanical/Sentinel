import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const lifetimeSeconds = 15 * 60;

const claimsSchema = z
  .object({
    investigationId: z.uuid(),
    purpose: z.enum(["refund_request", "bank_dispute"]),
    email: z.email(),
    sourceUrl: z.url().refine((url) => url.startsWith("https://")),
  })
  .strict();

type Claims = z.infer<typeof claimsSchema>;

function signature(
  secret: string,
  scope: {
    userId: string;
    investigationId: string;
    purpose: "refund_request" | "bank_dispute";
  },
  email: string,
  expires: string,
) {
  return createHmac("sha256", secret)
    .update(
      JSON.stringify([
        "sentinel-support-recipient-v3",
        scope.userId,
        scope.investigationId,
        scope.purpose,
        email,
        expires,
      ]),
    )
    .digest()
    .subarray(0, 16);
}

export async function signSupportRecipientEvidence(input: {
  claims: Claims;
  secret: string;
  userId: string;
  now?: Date;
}) {
  const claims = claimsSchema.parse(input.claims);
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1_000);
  const expires = (nowSeconds + lifetimeSeconds).toString(36);
  const email = Buffer.from(claims.email).toString("base64url");
  const scope = {
    userId: input.userId,
    investigationId: claims.investigationId,
    purpose: claims.purpose,
  };
  return `${email}.${expires}.${signature(input.secret, scope, claims.email, expires).toString("base64url")}`;
}

export async function verifySupportRecipientEvidence(input: {
  expected: {
    investigationId: string;
    purpose: "refund_request" | "bank_dispute";
    userId: string;
  };
  secret: string;
  token: string;
  now?: Date;
}) {
  try {
    const parts = input.token.replace(/\s+/g, "").split(".");
    if (parts.length !== 3) return null;
    const [encodedEmail, expires, encodedSignature] = parts;
    if (
      !encodedEmail ||
      !expires ||
      !encodedSignature ||
      !/^[a-z0-9]+$/.test(expires)
    )
      return null;
    const email = z
      .email()
      .parse(Buffer.from(encodedEmail, "base64url").toString("utf8"));
    if (Buffer.from(email).toString("base64url") !== encodedEmail) return null;
    if (
      Number.parseInt(expires, 36) <=
      Math.floor((input.now ?? new Date()).getTime() / 1000)
    )
      return null;
    const provided = Buffer.from(encodedSignature, "base64url");
    const expected = signature(input.secret, input.expected, email, expires);
    if (
      provided.length !== expected.length ||
      provided.toString("base64url") !== encodedSignature ||
      !timingSafeEqual(provided, expected)
    )
      return null;
    return { email };
  } catch {
    return null;
  }
}
