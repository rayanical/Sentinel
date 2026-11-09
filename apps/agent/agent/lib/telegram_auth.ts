import { parseServerEnv } from "@sentinel/config";
import { getAuthenticatedUserId, signAgentToken } from "@sentinel/core";
import { createSupabaseServerClient } from "@sentinel/db";
import type { TelegramMessage } from "eve/channels/telegram";
import { Client } from "eve/client";
import type { SessionAuthContext } from "eve/context";

export function sentinelTelegramAuth(userId: string): SessionAuthContext {
  return {
    attributes: {},
    authenticator: "jwt-hmac",
    issuer: "sentinel-api",
    principalId: userId,
    principalType: "service",
    subject: userId,
  };
}

export function serviceClient() {
  const runtimeEnv =
    (globalThis as { process?: { env: Record<string, string | undefined> } })
      .process?.env ?? {};
  const { SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } =
    parseServerEnv(runtimeEnv);
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Telegram linking requires Supabase service credentials");
  }
  return createSupabaseServerClient({
    serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY,
    url: SUPABASE_URL,
  });
}

export async function recordTelegramSession(input: {
  chatId: string;
  userId: string;
  sessionId: string;
}) {
  const supabase = serviceClient();
  const { data: thread, error } = await supabase
    .from("conversation_threads")
    .select("id, metadata, user_id")
    .eq("channel", "telegram")
    .eq("external_id", input.chatId)
    .maybeSingle();
  if (error) throw error;
  if (thread && thread.user_id !== input.userId) {
    throw new Error("Telegram thread belongs to another user");
  }
  const metadata =
    thread?.metadata &&
    typeof thread.metadata === "object" &&
    !Array.isArray(thread.metadata)
      ? thread.metadata
      : {};
  const update = {
    ...metadata,
    nativeTelegramSession: { sessionId: input.sessionId, version: 1 },
  };
  if (thread) {
    const result = await supabase
      .from("conversation_threads")
      .update({ metadata: update })
      .eq("id", thread.id);
    if (result.error) throw result.error;
  } else {
    const result = await supabase.from("conversation_threads").insert({
      channel: "telegram",
      external_id: input.chatId,
      metadata: update,
      title: "Telegram",
      user_id: input.userId,
    });
    if (result.error) throw result.error;
  }
}

async function retirePreviousSession(
  supabase: ReturnType<typeof serviceClient>,
  chatId: string,
  codeHash: string,
) {
  const now = new Date().toISOString();
  const { data: target, error: targetError } = await supabase
    .from("telegram_links")
    .select("user_id")
    .eq("link_code_hash", codeHash)
    .gt("link_code_expires_at", now)
    .is("revoked_at", null)
    .maybeSingle();
  if (targetError) throw targetError;
  if (!target) return true;
  const { data: previous, error: previousError } = await supabase
    .from("telegram_links")
    .select("user_id")
    .eq("telegram_chat_id", Number(chatId))
    .is("revoked_at", null)
    .not("linked_at", "is", null)
    .maybeSingle();
  if (previousError) throw previousError;
  const { data: thread, error: threadError } = await supabase
    .from("conversation_threads")
    .select("user_id, metadata")
    .eq("channel", "telegram")
    .eq("external_id", chatId)
    .maybeSingle();
  if (threadError) throw threadError;
  if (!thread) return !previous || previous.user_id === target.user_id;
  if (thread.user_id === target.user_id) return true;
  const metadata = thread?.metadata;
  const native =
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? metadata.nativeTelegramSession
      : undefined;
  if (
    !native ||
    typeof native !== "object" ||
    Array.isArray(native) ||
    native.version !== 1 ||
    typeof native.sessionId !== "string"
  )
    return false;

  const runtimeEnv =
    (globalThis as { process?: { env: Record<string, string | undefined> } })
      .process?.env ?? {};
  const env = parseServerEnv(runtimeEnv);
  if (!env.SENTINEL_AGENT_AUTH_SECRET) return false;
  const secret = env.SENTINEL_AGENT_AUTH_SECRET;
  const client = new Client({
    baseUrl: env.EVE_AGENT_URL,
    auth: {
      bearer: () =>
        signAgentToken(
          {
            audience: "sentinel-eve",
            issuer: "sentinel-api",
            userId: thread.user_id,
          },
          secret,
        ),
    },
  });
  try {
    const result = await (
      await client.sessions.attach(native.sessionId).end()
    ).result();
    return result.status === "completed" && result.sessionEnded;
  } catch {
    return false;
  }
}

export async function resolveTelegramMessage(
  message: TelegramMessage,
  send: (text: string) => Promise<unknown>,
) {
  if (
    message.chat.type !== "private" ||
    !message.from ||
    message.from.isBot ||
    message.chat.id !== message.from.id
  ) {
    return null;
  }

  const supabase = serviceClient();
  const match = message.text
    .trim()
    .match(/^(?:\/start\s+)?([A-HJ-NP-Z2-9]{3})[-\s]?([A-HJ-NP-Z2-9]{3})$/i);
  if (match) {
    const code = `${match[1]}${match[2]}`.toUpperCase();
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(code),
    );
    const codeHash = Array.from(new Uint8Array(hash), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const chatId = Number(message.chat.id);
    if (!Number.isSafeInteger(chatId)) return null;
    if (!(await retirePreviousSession(supabase, message.chat.id, codeHash))) {
      await send("I couldn't safely relink this chat yet. Please try again.");
      return null;
    }
    const { data, error } = await supabase.rpc("claim_telegram_link", {
      p_code_hash: codeHash,
      p_first_name: message.from.firstName ?? null,
      p_last_name: message.from.lastName ?? null,
      p_metadata: { telegramChatType: "private" },
      p_now: new Date().toISOString(),
      p_telegram_chat_id: chatId,
      p_telegram_user_id: chatId,
      p_username: message.from.username ?? null,
    });
    if (error) throw error;
    const link = data[0];
    if (link) {
      const { error: auditError } = await supabase.from("audit_logs").insert({
        action: "telegram.linked",
        entity_id: link.id,
        entity_type: "telegram_link",
        metadata: { telegramChatId: chatId, telegramUserId: chatId },
        user_id: link.user_id,
      });
      if (auditError) throw auditError;
      await send(
        "All set! Just text me whenever you need a hand with your money.",
      );
      return null;
    }
  }

  const { data: link, error } = await supabase
    .from("telegram_links")
    .select("user_id, telegram_user_id, first_name, last_name, username")
    .eq("telegram_chat_id", Number(message.chat.id))
    .is("revoked_at", null)
    .not("linked_at", "is", null)
    .maybeSingle();
  if (error) throw error;
  if (
    !link ||
    (link.telegram_user_id !== null &&
      link.telegram_user_id !== Number(message.from.id))
  ) {
    await send(
      "Send the Telegram link code from Sentinel setup to connect this chat.",
    );
    return null;
  }
  const profile = {
    first_name: message.from.firstName ?? link.first_name,
    last_name: message.from.lastName ?? null,
    username: message.from.username ?? null,
  };
  if (
    profile.first_name !== link.first_name ||
    profile.last_name !== link.last_name ||
    profile.username !== link.username
  ) {
    const { error: updateError } = await supabase
      .from("telegram_links")
      .update(profile)
      .eq("user_id", link.user_id)
      .eq("telegram_chat_id", Number(message.chat.id))
      .is("revoked_at", null);
    if (updateError) throw updateError;
  }
  return { auth: sentinelTelegramAuth(link.user_id) };
}

export function telegramSessionUser(auth: SessionAuthContext | null) {
  return getAuthenticatedUserId(auth);
}
