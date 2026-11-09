import { parseServerEnv } from "@sentinel/config";
import { getAuthenticatedUserId, signAgentToken } from "@sentinel/core";
import {
  transactionQueryResultSchema,
  transactionQuerySchema,
} from "@sentinel/schemas";
import { defineTool } from "eve/tools";

export { getAuthenticatedUserId } from "@sentinel/core";

export default defineTool({
  description:
    "Query the authenticated user's private transactions. List includes bank records and unmatched Wallet purchases in one ordered, paginated result; matched Wallet evidence appears on its bank transaction. Wallet-only records are excluded when walletFilter indicates unsupported account, category, payment-channel, or bank-pending filters. Ambiguous Wallet records may be duplicates. Aggregate and cash_flow use bank records only. Check coverage before claiming a complete history or total: requestedFrom is a requested limit, not proof the bank supplied every transaction; loading and unknown mean completeness cannot be established. Amounts are absolute and direction is explicit.",
  inputSchema: transactionQuerySchema,
  outputSchema: transactionQueryResultSchema,
  async execute(input, ctx) {
    const userId = getAuthenticatedUserId(ctx.session.auth.current);
    const runtimeEnv =
      (globalThis as { process?: { env: Record<string, string | undefined> } })
        .process?.env ?? {};
    const env = parseServerEnv(runtimeEnv);
    if (!env.SENTINEL_AGENT_AUTH_SECRET)
      throw new Error("Agent API authentication is not configured");
    const token = await signAgentToken(
      { audience: "sentinel-api", issuer: "sentinel-eve", userId },
      env.SENTINEL_AGENT_AUTH_SECRET,
    );
    const response = await fetch(
      `${env.SENTINEL_API_URL}/internal/transactions/query`,
      {
        body: JSON.stringify(input),
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "X-Eve-Session-Id": ctx.session.id,
        },
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      throw new Error(
        body.message ?? "Transactions are temporarily unavailable",
      );
    }
    return transactionQueryResultSchema.parse(await response.json());
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
