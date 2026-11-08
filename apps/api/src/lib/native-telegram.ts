import { parseServerEnv } from "@sentinel/config";
import { signAgentToken } from "@sentinel/core";
import type {
  InvestigationResult,
  InvestigationTransaction,
} from "@sentinel/schemas";

export type InvestigationBatchAlertCase = {
  investigationId: string;
  transactionId: string;
  transaction: InvestigationTransaction;
  result: InvestigationResult;
};

export async function sendInvestigationAlert(input: {
  chatId: number;
  investigationId: string;
  deliveryId: string;
  deliveryKind: "proactive" | "reminder";
  transactionId: string;
  message: string;
  result: InvestigationResult;
  userId: string;
}) {
  const env = parseServerEnv(process.env);
  if (!env.SENTINEL_AGENT_AUTH_SECRET) {
    throw new Error("SENTINEL_AGENT_AUTH_SECRET is required");
  }
  const token = await signAgentToken(
    { audience: "sentinel-eve", issuer: "sentinel-api", userId: input.userId },
    env.SENTINEL_AGENT_AUTH_SECRET,
  );
  const response = await fetch(`${env.EVE_AGENT_URL}/internal/telegram/alert`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      chatId: input.chatId,
      investigationId: input.investigationId,
      deliveryId: input.deliveryId,
      deliveryKind: input.deliveryKind,
      transactionId: input.transactionId,
      message: input.message,
      result: input.result,
    }),
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error("Eve could not deliver Telegram alert");
  return true;
}

export async function sendInvestigationBatchAlert(input: {
  chatId: number;
  batchId: string;
  deliveryId: string;
  deliveryKind: "proactive_batch";
  message: string;
  cases: InvestigationBatchAlertCase[];
  userId: string;
}) {
  const env = parseServerEnv(process.env);
  if (!env.SENTINEL_AGENT_AUTH_SECRET) {
    throw new Error("SENTINEL_AGENT_AUTH_SECRET is required");
  }
  const token = await signAgentToken(
    { audience: "sentinel-eve", issuer: "sentinel-api", userId: input.userId },
    env.SENTINEL_AGENT_AUTH_SECRET,
  );
  const response = await fetch(`${env.EVE_AGENT_URL}/internal/telegram/alert`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      chatId: input.chatId,
      batchId: input.batchId,
      deliveryId: input.deliveryId,
      deliveryKind: input.deliveryKind,
      message: input.message,
      cases: input.cases,
    }),
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok)
    throw new Error("Eve could not deliver Telegram batch alert");
  return true;
}
