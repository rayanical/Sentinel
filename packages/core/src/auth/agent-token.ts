const encoder = new TextEncoder();

export interface AgentTokenClaims {
  audience: "sentinel-api" | "sentinel-eve";
  expiresAt: number;
  issuedAt: number;
  issuer: "sentinel-api" | "sentinel-eve";
  userId: string;
}

function encode(value: string | Uint8Array) {
  const bytes = typeof value === "string" ? encoder.encode(value) : value;
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join(
    "",
  );
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function decode(value: string) {
  const padded = value
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  return new TextDecoder().decode(
    Uint8Array.from(atob(padded), (character) => character.charCodeAt(0)),
  );
}

async function signature(value: string, secret: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  return new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(value)),
  );
}

export async function signAgentToken(
  input: Pick<AgentTokenClaims, "audience" | "issuer" | "userId">,
  secret: string,
  now = Date.now(),
) {
  const claims: AgentTokenClaims = {
    ...input,
    expiresAt: Math.floor(now / 1000) + 60,
    issuedAt: Math.floor(now / 1000),
  };
  const header = encode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = encode(
    JSON.stringify({
      aud: claims.audience,
      exp: claims.expiresAt,
      iat: claims.issuedAt,
      iss: claims.issuer,
      sub: claims.userId,
    }),
  );
  const unsigned = `${header}.${payload}`;
  return `${unsigned}.${encode(await signature(unsigned, secret))}`;
}

export async function verifyAgentToken(
  token: string,
  expected: Pick<AgentTokenClaims, "audience" | "issuer">,
  secret: string,
  now = Date.now(),
) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, suppliedSignature] = parts as [
    string,
    string,
    string,
  ];
  const expectedSignature = encode(
    await signature(`${header}.${payload}`, secret),
  );
  if (suppliedSignature.length !== expectedSignature.length) return null;

  let mismatch = 0;
  for (let index = 0; index < suppliedSignature.length; index += 1) {
    mismatch |=
      suppliedSignature.charCodeAt(index) ^ expectedSignature.charCodeAt(index);
  }
  if (mismatch !== 0) return null;

  try {
    const claims = JSON.parse(decode(payload)) as Record<string, unknown>;
    if (
      claims.aud !== expected.audience ||
      claims.iss !== expected.issuer ||
      typeof claims.sub !== "string" ||
      typeof claims.exp !== "number" ||
      claims.exp < Math.floor(now / 1000)
    )
      return null;
    return { userId: claims.sub };
  } catch {
    return null;
  }
}
