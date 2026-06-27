import { createHash, timingSafeEqual } from "node:crypto";
import { decodeProtectedHeader, importJWK, type JWK, jwtVerify } from "jose";
import type { PlaidApi } from "plaid";
import { createPlaidClient } from "./plaid";

const MAX_WEBHOOK_AGE_SECONDS = 5 * 60;
const MAX_FUTURE_SKEW_SECONDS = 5;

type VerificationKey = JWK & {
  created_at?: number;
  expired_at?: number | null;
};

const verificationKeyCache = new Map<
  string,
  { expiresAt: number; key: VerificationKey }
>();

export class PlaidWebhookVerificationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "PlaidWebhookVerificationError";
  }
}

export async function verifyPlaidWebhook(input: {
  now?: number;
  plaid?: Pick<PlaidApi, "webhookVerificationKeyGet">;
  rawBody: Uint8Array;
  token: string | undefined;
}) {
  if (!input.token) {
    throw new PlaidWebhookVerificationError(
      "missing_verification_header",
      "Missing Plaid-Verification header.",
    );
  }

  let header: ReturnType<typeof decodeProtectedHeader>;

  try {
    header = decodeProtectedHeader(input.token);
  } catch {
    throw new PlaidWebhookVerificationError(
      "invalid_verification_header",
      "Plaid-Verification is not a valid JWT.",
    );
  }

  if (header.alg !== "ES256" || typeof header.kid !== "string") {
    throw new PlaidWebhookVerificationError(
      "invalid_verification_algorithm",
      "Plaid webhook JWT must use ES256 and include a key ID.",
    );
  }

  const plaid = input.plaid ?? createPlaidClient();
  const key = await getVerificationKey(plaid, header.kid);

  if (
    key.alg !== "ES256" ||
    key.kty !== "EC" ||
    key.crv !== "P-256" ||
    key.kid !== header.kid ||
    (key.use !== undefined && key.use !== "sig")
  ) {
    throw new PlaidWebhookVerificationError(
      "invalid_verification_key",
      "Plaid returned an incompatible webhook verification key.",
    );
  }

  const now = input.now ?? Math.floor(Date.now() / 1000);

  if (typeof key.expired_at === "number" && key.expired_at <= now) {
    throw new PlaidWebhookVerificationError(
      "expired_verification_key",
      "Plaid webhook verification key has expired.",
    );
  }

  let payload: Awaited<ReturnType<typeof jwtVerify>>["payload"];

  try {
    const publicKey = await importJWK(key, "ES256");
    const verified = await jwtVerify(input.token, publicKey, {
      algorithms: ["ES256"],
    });
    payload = verified.payload;
  } catch {
    throw new PlaidWebhookVerificationError(
      "invalid_signature",
      "Plaid webhook signature verification failed.",
    );
  }

  if (
    typeof payload.iat !== "number" ||
    payload.iat > now + MAX_FUTURE_SKEW_SECONDS ||
    now - payload.iat > MAX_WEBHOOK_AGE_SECONDS
  ) {
    throw new PlaidWebhookVerificationError(
      "stale_webhook",
      "Plaid webhook JWT is older than five minutes.",
    );
  }

  const claimedHash = payload.request_body_sha256;
  const bodySha256 = createHash("sha256").update(input.rawBody).digest("hex");

  if (
    typeof claimedHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(claimedHash) ||
    !timingSafeEqual(
      Buffer.from(claimedHash, "hex"),
      Buffer.from(bodySha256, "hex"),
    )
  ) {
    throw new PlaidWebhookVerificationError(
      "body_hash_mismatch",
      "Plaid webhook body hash does not match the signed request.",
    );
  }

  const eventKey = createHash("sha256").update(input.token).digest("hex");

  return { bodySha256, eventKey, payload };
}

async function getVerificationKey(
  plaid: Pick<PlaidApi, "webhookVerificationKeyGet">,
  keyId: string,
) {
  const cached = verificationKeyCache.get(keyId);

  if (cached && cached.expiresAt > Date.now()) {
    return cached.key;
  }

  const response = await plaid.webhookVerificationKeyGet({ key_id: keyId });
  const key = response.data.key as VerificationKey;
  const keyExpiry =
    typeof key.expired_at === "number"
      ? key.expired_at * 1000
      : Date.now() + 60 * 60 * 1000;

  verificationKeyCache.set(keyId, {
    expiresAt: Math.min(keyExpiry, Date.now() + 60 * 60 * 1000),
    key,
  });

  return key;
}
