import { jwtHmac, localDev } from "eve/channels/auth";
import { eveChannel } from "eve/channels/eve";

const runtimeEnv =
  (globalThis as { process?: { env: Record<string, string | undefined> } })
    .process?.env ?? {};
const secret = runtimeEnv.SENTINEL_AGENT_AUTH_SECRET;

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
    localDev(),
  ],
});
