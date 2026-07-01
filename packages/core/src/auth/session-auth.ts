import { z } from "zod";

export interface AgentSessionAuth {
  authenticator: string;
  issuer?: string;
  principalType: string;
  subject?: string;
}

export function getAuthenticatedUserId(
  auth: AgentSessionAuth | null | undefined,
) {
  const subject = z.uuid().safeParse(auth?.subject);
  if (
    !subject.success ||
    auth?.authenticator !== "jwt-hmac" ||
    auth.issuer !== "sentinel-api" ||
    auth.principalType !== "service"
  ) {
    throw new Error("An authenticated user is required");
  }
  return subject.data;
}
