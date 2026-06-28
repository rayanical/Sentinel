import { parseServerEnv } from "@sentinel/config";
import { signAgentToken } from "@sentinel/core";
import {
  transactionQueryResultSchema,
  transactionQuerySchema,
} from "@sentinel/schemas";
import { defineTool } from "eve/tools";

export default defineTool({
  description:
    "Query the authenticated user's private transactions. Use this for lists, merchant/account/date filters, spending or income totals, largest/smallest transactions, and grouped summaries. Amounts are normalized absolute values and direction is explicit; never infer direction from a sign. The user, database schema, columns, and joins cannot be selected.",
  inputSchema: transactionQuerySchema,
  outputSchema: transactionQueryResultSchema,
  async execute(input, ctx) {
    const userId = ctx.session.auth.current?.principalId;
    if (!userId || ctx.session.auth.current?.principalType !== "user") {
      throw new Error(
        "An authenticated user is required to query transactions",
      );
    }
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
