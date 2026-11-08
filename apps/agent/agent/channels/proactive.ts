import { verifyAgentToken } from "@sentinel/core";
import {
  investigationResultSchema,
  proactiveBatchTelegramAlertSchema,
} from "@sentinel/schemas";
import { defineChannel, POST } from "eve/channels";
import { z } from "zod";
import { sentinelTelegramAuth } from "../lib/telegram_auth";
import telegram from "./telegram";

const singleAlertSchema = z
  .object({
    chatId: z.number().int().positive(),
    investigationId: z.uuid(),
    deliveryId: z.uuid(),
    deliveryKind: z.enum(["proactive", "reminder"]),
    transactionId: z.uuid(),
    message: z.string().trim().min(1).max(4096),
    result: investigationResultSchema,
  })
  .strict();
const alertSchema = z.discriminatedUnion("deliveryKind", [
  singleAlertSchema,
  proactiveBatchTelegramAlertSchema,
]);

export default defineChannel({
  routes: [
    POST("/internal/telegram/alert", async (request, { to }) => {
      const secret = (
        globalThis as { process?: { env: Record<string, string | undefined> } }
      ).process?.env.SENTINEL_AGENT_AUTH_SECRET;
      const token = request.headers
        .get("authorization")
        ?.match(/^Bearer (.+)$/i)?.[1];
      if (!secret || !token)
        return new Response("Unauthorized", { status: 401 });
      const principal = await verifyAgentToken(
        token,
        { audience: "sentinel-eve", issuer: "sentinel-api" },
        secret,
      );
      if (!principal || !z.uuid().safeParse(principal.userId).success) {
        return new Response("Unauthorized", { status: 401 });
      }
      const parsed = alertSchema.safeParse(
        await request.json().catch(() => null),
      );
      if (!parsed.success)
        return new Response("Invalid alert", { status: 400 });
      const alert = parsed.data;
      const context =
        alert.deliveryKind === "proactive_batch"
          ? [
              `This is the one consolidated notification for proactive batch ${alert.batchId}. The user may follow up naturally in this Telegram conversation. Match their question to the relevant transaction and investigation below. Use exact persisted findings, distinguish facts from uncertainty, and use find_investigation_context when deeper history or actions are needed. ${alert.cases
                .map(
                  (item) =>
                    `Investigation ${item.investigationId} for exact transaction ${item.transactionId}: transaction snapshot ${JSON.stringify(item.transaction)}; persisted finding ${JSON.stringify(item.result)}.`,
                )
                .join(" ")}`,
            ]
          : [
              `Investigation ${alert.investigationId} for exact transaction ${alert.transactionId} is the case behind this ${alert.deliveryKind} message. Its persisted findings are ${JSON.stringify(alert.result)}. Use these findings to answer follow-up questions, and distinguish evidence from uncertainty.`,
            ];
      const delivery = await to(telegram, { chatId: alert.chatId }).send(
        alert.deliveryKind === "proactive_batch"
          ? `A completed proactive batch has a single consolidated alert to deliver. Send only this alert as your reply, without calling tools or adding claims: ${alert.message}`
          : `A completed investigation has a user-authorized alert or reminder to deliver. Send only this alert as your reply, without calling tools or adding claims: ${alert.message}`,
        {
          auth: sentinelTelegramAuth(principal.userId),
          context,
          idempotencyKey: `${alert.deliveryKind}:${alert.deliveryId}`,
          turnPolicy: "queue",
        },
      );
      const result = await delivery.result();
      const alreadyAccepted = result.outcome === "ignored";
      if (
        !alreadyAccepted &&
        (result.status !== "completed" || !result.reply?.trim())
      ) {
        return new Response("Alert failed", { status: 502 });
      }
      return Response.json({ ok: true });
    }),
  ],
});
