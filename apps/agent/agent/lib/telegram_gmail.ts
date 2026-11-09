import { parseServerEnv } from "@sentinel/config";
import { signAgentToken } from "@sentinel/core";
import type {
  TelegramCallbackQuery,
  TelegramHandle,
} from "eve/channels/telegram";
import { serviceClient } from "./telegram_auth";

export async function showPendingDraftApproval(
  userId: string,
  chatId: string,
  telegram: TelegramHandle,
) {
  const { data, error } = await serviceClient()
    .from("gmail_send_approvals")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "pending")
    .is("chat_id", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (data) await showDraftApproval(userId, chatId, data.id, telegram);
}

export async function showDraftApproval(
  userId: string,
  chatId: string,
  approvalId: string,
  telegram: TelegramHandle,
) {
  const db = serviceClient();
  const { data: approval, error } = await db
    .from("gmail_send_approvals")
    .select("*")
    .eq("id", approvalId)
    .eq("user_id", userId)
    .eq("status", "pending")
    .is("chat_id", null)
    .maybeSingle();
  if (error) throw error;
  if (!approval) return;
  await telegram.sendMessage(
    `To: ${approval.recipient}\nSubject: ${approval.subject}\n\n${approval.body}`,
  );
  const message = await telegram.sendMessage({
    text: "Ready to send? You can also ask me to change it or say no.",
    reply_markup: {
      inline_keyboard: [
        [{ text: "Send", callback_data: `gmail:${approval.id}` }],
      ],
    },
  });
  if (!message.id)
    throw new Error("Telegram did not return an approval message ID");
  const bound = await db
    .from("gmail_send_approvals")
    .update({ chat_id: chatId, telegram_message_id: message.id })
    .eq("id", approval.id)
    .eq("user_id", userId)
    .eq("status", "pending")
    .is("chat_id", null);
  if (bound.error) throw bound.error;
}

export async function cancelDraftApprovals(userId: string) {
  const result = await serviceClient()
    .from("gmail_send_approvals")
    .update({ status: "cancelled" })
    .eq("user_id", userId)
    .eq("status", "pending");
  if (result.error) throw result.error;
}

export async function handleDraftCallback(
  query: TelegramCallbackQuery,
  telegram: TelegramHandle,
) {
  const match = query.data?.match(/^gmail:([0-9a-f-]{36})$/i);
  if (
    !match ||
    !query.message ||
    query.message.chat.type !== "private" ||
    query.from.isBot ||
    query.from.id !== query.message.chat.id
  )
    return;
  const db = serviceClient();
  const chatId = query.message.chat.id;
  const { data: link, error } = await db
    .from("telegram_links")
    .select("user_id,telegram_user_id")
    .eq("telegram_chat_id", Number(chatId))
    .is("revoked_at", null)
    .not("linked_at", "is", null)
    .maybeSingle();
  if (error || !link || link.telegram_user_id !== Number(query.from.id)) {
    await telegram.answerCallbackQuery({
      callbackQueryId: query.id,
      text: "This chat isn't linked.",
    });
    return;
  }
  await telegram.answerCallbackQuery({
    callbackQueryId: query.id,
    text: "Checking your draft…",
  });
  const runtimeEnv =
    (globalThis as { process?: { env: Record<string, string | undefined> } })
      .process?.env ?? {};
  const env = parseServerEnv(runtimeEnv);
  if (!env.SENTINEL_AGENT_AUTH_SECRET)
    throw new Error("Agent API authentication is not configured");
  const token = await signAgentToken(
    { audience: "sentinel-api", issuer: "sentinel-eve", userId: link.user_id },
    env.SENTINEL_AGENT_AUTH_SECRET,
  );
  try {
    const response = await fetch(
      `${env.SENTINEL_API_URL}/internal/gmail/approve-send`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          approvalId: match[1],
          chatId,
          messageId: query.message.messageId,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      },
    );
    const result = (await response.json()) as { status?: string };
    const message =
      result.status === "sent"
        ? "Sent."
        : result.status === "changed"
          ? "That draft changed since you reviewed it. Ask me to prepare it again."
          : result.status === "unavailable"
            ? "That send button is no longer active."
            : "I couldn't confirm whether Gmail sent it. Please check Sent before trying again.";
    await telegram.editMessageReplyMarkup({
      messageId: query.message.messageId,
      replyMarkup: { inline_keyboard: [] },
    });
    await telegram.sendMessage(message);
  } catch {
    await telegram.sendMessage(
      "I couldn't confirm whether Gmail sent it. Please check Sent before trying again.",
    );
  }
}
