import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";

const issuer = "sentinel-api";
const audience = "sentinel-gmail-draft-recipient";
const lifetimeSeconds = 15 * 60;
const encoder = new TextEncoder();

const claimsSchema = z
  .object({
    investigationId: z.uuid(),
    purpose: z.enum(["refund_request", "bank_dispute"]),
    email: z.email(),
    sourceUrl: z.url().refine((url) => url.startsWith("https://")),
  })
  .strict();

type Claims = z.infer<typeof claimsSchema>;

function keyFromSecret(secret: string) {
  return encoder.encode(`${secret}:sentinel-support-recipient-v1`);
}

export async function signSupportRecipientEvidence(input: {
  claims: Claims;
  secret: string;
  userId: string;
  now?: Date;
}) {
  const claims = claimsSchema.parse(input.claims);
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1_000);
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(input.userId)
    .setIssuedAt(nowSeconds)
    .setExpirationTime(nowSeconds + lifetimeSeconds)
    .sign(keyFromSecret(input.secret));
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
    const { payload } = await jwtVerify(
      input.token,
      keyFromSecret(input.secret),
      {
        audience,
        currentDate: input.now,
        issuer,
      },
    );
    const claims = claimsSchema.parse({
      email: payload.email,
      investigationId: payload.investigationId,
      purpose: payload.purpose,
      sourceUrl: payload.sourceUrl,
    });
    if (
      payload.sub !== input.expected.userId ||
      claims.investigationId !== input.expected.investigationId ||
      claims.purpose !== input.expected.purpose
    )
      return null;
    return claims;
  } catch {
    return null;
  }
}
