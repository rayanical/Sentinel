import { jwtHmac, localDev } from "eve/channels/auth";
import { type EveAuthFn, eveChannel } from "eve/channels/eve";
import { z } from "zod";

const runtimeEnv =
  (globalThis as { process?: { env: Record<string, string | undefined> } })
    .process?.env ?? {};
const secret = runtimeEnv.SENTINEL_AGENT_AUTH_SECRET;
const devAuth = localDev();

// Eve grants tool stubs only to the authenticated caller. This local-only
// opt-in gives eval sessions an isolated canonical user without widening API auth.
const localEvalAuth: EveAuthFn = async (request) => {
  if (runtimeEnv.SENTINEL_LOCAL_EVAL_TOOL_STUBS !== "1") return null;
  const caller = await devAuth(request);
  const userId = request.headers.get("x-sentinel-eval-user-id");
  const parsedUserId = z.uuid().safeParse(userId);
  if (!caller || !parsedUserId.success) return null;
  const canonicalUserId = parsedUserId.data;
  const memoryEnabled =
    request.headers.get("x-sentinel-eval-memory") === "enabled";

  return {
    attributes: {
      ...caller.attributes,
      "sentinel-local-eval": "true",
      "sentinel-local-eval-memory": memoryEnabled ? "enabled" : "disabled",
    },
    allowToolStubs: true,
    authenticator: "jwt-hmac",
    issuer: "sentinel-api",
    principalId: `sentinel-local-eval:${canonicalUserId}`,
    principalType: "service",
    subject: canonicalUserId,
  };
};

export default eveChannel({
  auth: [
    ...(secret
      ? [
          jwtHmac({
            algorithm: "HS256",
            audiences: ["sentinel-eve"],
            issuer: "sentinel-api",
            secret,
          }),
        ]
      : []),
    localEvalAuth,
    devAuth,
  ],
});
