import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { parseServerEnv } from "@sentinel/config";
import type { Json, TablesInsert } from "@sentinel/db";
import {
  type AgentRespondResponse,
  agentRespondRequestSchema,
  type TelegramUpdate,
  telegramUpdateSchema,
} from "@sentinel/schemas";
import { Hono } from "hono";
import { respondToAgentMessage } from "../lib/agent-response";
import { createSupabaseServiceClient } from "../lib/supabase";
import { sendTelegramMessage } from "../lib/telegram";
import type { ApiEnv } from "../types";

const LINK_CODE_LENGTH = 6;
const LINK_CODE_TTL_MINUTES = 15;
const LINK_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LINK_CODE_PATTERN = /[A-HJ-NP-Z2-9]{3}[-\s]?[A-HJ-NP-Z2-9]{3}/i;
const PRIVATE_CHAT_REQUIRED_REPLY =
  "For your privacy, message me directly to link Sentinel or discuss your finances.";
const AGENT_UNAVAILABLE_REPLY =
  "I'm having trouble checking that right now. Nothing changed.";

type SupabaseServiceClient = ReturnType<typeof createSupabaseServiceClient>;
type TelegramMessage = NonNullable<TelegramUpdate["message"]>;

export const telegramApiRoutes = new Hono<ApiEnv>()
  .post("/link-code", async (c) => {
    const userId = c.get("userId");
    const supabase = createSupabaseServiceClient();

    await ensureProfile(supabase, userId);

    const result = await createLinkCode(supabase, userId);

    await writeAuditLog(supabase, {
      action: "telegram.link_code.created",
      entity_id: result.linkId,
      entity_type: "telegram_link",
      metadata: toJson({
        expiresAt: result.expiresAt,
      }),
      user_id: userId,
    });

    return c.json(
      {
        code: result.code,
        expiresAt: result.expiresAt,
        ok: true,
      },
      201,
    );
  })
  .get("/status", async (c) => {
    const supabase = createSupabaseServiceClient();
    const { data, error } = await supabase
      .from("telegram_links")
      .select("first_name, last_name, linked_at, telegram_chat_id, username")
      .eq("user_id", c.get("userId"))
      .is("revoked_at", null)
      .maybeSingle();
    if (error) throw error;
    return c.json({
      connected: data?.telegram_chat_id != null,
      firstName: data?.first_name ?? null,
      lastName: data?.last_name ?? null,
      linkedAt: data?.linked_at ?? null,
      username: data?.username ?? null,
    });
  });

export const telegramWebhookRoutes = new Hono<ApiEnv>().post("/", async (c) => {
  if (!isValidTelegramSecret(c.req.header("x-telegram-bot-api-secret-token"))) {
    return c.json({ error: "invalid_telegram_secret", ok: false }, 401);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = telegramUpdateSchema.safeParse(body);

  if (!parsed.success) {
    return c.json({ error: "invalid_update", ok: false }, 400);
  }

  const update = parsed.data;
  const message = update.message;

  if (!message?.text) {
    return c.json({
      ok: true,
      status: "ignored",
      updateId: update.update_id,
    });
  }

  if (message.chat.type !== "private") {
    const replySent = await sendTelegramMessage(
      message.chat.id,
      PRIVATE_CHAT_REQUIRED_REPLY,
    ).catch(() => false);

    return c.json({
      ok: true,
      replySent,
      status: "private_chat_required",
      updateId: update.update_id,
    });
  }

  const supabase = createSupabaseServiceClient();
  const claimed = await claimTelegramUpdate(supabase, update.update_id);
  if (!claimed) {
    return c.json({
      ok: true,
      status: "duplicate",
      updateId: update.update_id,
    });
  }
  const linkCode = extractLinkCode(message.text);

  if (linkCode) {
    const linked = await linkTelegramChat(supabase, {
      code: linkCode,
      message,
      updateId: update.update_id,
    });

    if (linked) {
      const replySent = await sendTelegramMessage(
        message.chat.id,
        "You're linked. Ask me for your latest transactions when you're ready.",
      );

      return c.json({
        ok: true,
        replySent,
        status: "linked",
        updateId: update.update_id,
      });
    }
  }

  const link = await findTelegramLinkByChatId(supabase, message.chat.id);

  if (!link) {
    const replySent = await sendTelegramMessage(
      message.chat.id,
      "Send the Telegram link code from Sentinel setup to connect this chat.",
    );

    return c.json({
      ok: true,
      replySent,
      status: "unlinked",
      updateId: update.update_id,
    });
  }

  const thread = await getOrCreateTelegramThread(supabase, {
    chatId: message.chat.id,
    chatType: message.chat.type,
    userId: link.user_id,
  });

  await insertConversationMessage(supabase, {
    content: message.text,
    metadata: toJson({
      telegramChatId: message.chat.id,
      telegramMessageId: message.message_id,
      telegramUpdateId: update.update_id,
      telegramUserId: message.from?.id ?? null,
    }),
    role: "user",
    threadId: thread.id,
    userId: link.user_id,
  });

  await touchThread(supabase, thread.id, message.date);

  await writeAuditLog(supabase, {
    action: "telegram.message.received",
    entity_id: thread.id,
    entity_type: "conversation_thread",
    metadata: toJson({
      telegramChatId: message.chat.id,
      telegramMessageId: message.message_id,
      telegramUpdateId: update.update_id,
    }),
    user_id: link.user_id,
  });

  let response: AgentRespondResponse;
  try {
    response = await respondToAgentMessage({
      eveSessionState: getEveSessionState(thread.metadata),
      messageText: message.text,
      onSessionState: (state) => saveEveSessionState(supabase, thread, state),
      userId: link.user_id,
    });
  } catch {
    const replySent = await sendTelegramMessage(
      message.chat.id,
      AGENT_UNAVAILABLE_REPLY,
    ).catch(() => false);

    await writeAuditLog(supabase, {
      action: "agent.response.failed",
      entity_id: thread.id,
      entity_type: "conversation_thread",
      metadata: toJson({
        failure: "agent_unavailable",
        fallbackReplySent: replySent,
        telegramChatId: message.chat.id,
        telegramUpdateId: update.update_id,
      }),
      user_id: link.user_id,
    }).catch(() => undefined);

    return c.json({
      ok: true,
      replySent,
      status: "agent_unavailable",
      updateId: update.update_id,
    });
  }

  await saveEveSessionState(supabase, thread, response.eveSessionState);

  const assistantMessage = await insertConversationMessage(supabase, {
    content: response.reply,
    metadata: toJson({
      eveSessionId: response.eveSessionState.sessionId,
      telegramChatId: message.chat.id,
      telegramUpdateId: update.update_id,
    }),
    role: "assistant",
    threadId: thread.id,
    userId: link.user_id,
  });

  const replySent = await sendTelegramMessage(message.chat.id, response.reply);

  await writeAuditLog(supabase, {
    action: "agent.response.sent",
    entity_id: assistantMessage.id,
    entity_type: "conversation_message",
    metadata: toJson({
      replySent,
      telegramChatId: message.chat.id,
      telegramUpdateId: update.update_id,
      threadId: thread.id,
    }),
    user_id: link.user_id,
  });

  return c.json({
    ok: true,
    replySent,
    status: "message_handled",
    updateId: update.update_id,
  });
});

async function claimTelegramUpdate(
  supabase: SupabaseServiceClient,
  updateId: number,
) {
  const { error } = await supabase
    .from("telegram_webhook_updates")
    .insert({ update_id: updateId });
  if (!error) return true;
  if (error.code === "23505") return false;
  throw error;
}

function generateLinkCode() {
  let code = "";

  for (let index = 0; index < LINK_CODE_LENGTH; index += 1) {
    code += LINK_CODE_ALPHABET[randomInt(LINK_CODE_ALPHABET.length)];
  }

  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

function normalizeLinkCode(code: string) {
  return code.replace(/[^a-z0-9]/gi, "").toUpperCase();
}

function hashLinkCode(code: string) {
  return createHash("sha256").update(normalizeLinkCode(code)).digest("hex");
}

function extractLinkCode(text: string) {
  const match = text.match(LINK_CODE_PATTERN);

  return match ? normalizeLinkCode(match[0]) : null;
}

async function createLinkCode(supabase: SupabaseServiceClient, userId: string) {
  let lastError: unknown;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateLinkCode();
    const expiresAt = new Date(
      Date.now() + LINK_CODE_TTL_MINUTES * 60 * 1000,
    ).toISOString();

    try {
      const link = await upsertPendingTelegramLink(supabase, {
        expiresAt,
        linkCodeHash: hashLinkCode(code),
        userId,
      });

      return {
        code,
        expiresAt,
        linkId: link.id,
      };
    } catch (error) {
      lastError = error;

      if (!isUniqueViolation(error)) {
        throw error;
      }
    }
  }

  throw lastError;
}

async function upsertPendingTelegramLink(
  supabase: SupabaseServiceClient,
  input: {
    expiresAt: string;
    linkCodeHash: string;
    userId: string;
  },
) {
  const existing = await getActiveTelegramLinkForUser(supabase, input.userId);

  if (existing) {
    if (existing.telegram_chat_id != null) {
      const { error: revokeError } = await supabase
        .from("telegram_links")
        .update({ revoked_at: new Date().toISOString() })
        .eq("id", existing.id);
      if (revokeError) throw revokeError;
      return insertPendingTelegramLink(supabase, input);
    }
    const { data, error } = await supabase
      .from("telegram_links")
      .update({
        link_code_expires_at: input.expiresAt,
        link_code_hash: input.linkCodeHash,
      })
      .eq("id", existing.id)
      .select("id")
      .single();

    if (error) {
      throw error;
    }

    return data;
  }

  return insertPendingTelegramLink(supabase, input);
}

async function insertPendingTelegramLink(
  supabase: SupabaseServiceClient,
  input: { expiresAt: string; linkCodeHash: string; userId: string },
) {
  const { data, error } = await supabase
    .from("telegram_links")
    .insert({
      link_code_expires_at: input.expiresAt,
      link_code_hash: input.linkCodeHash,
      metadata: toJson({
        source: "web_setup",
      }),
      user_id: input.userId,
    })
    .select("id")
    .single();

  if (error) {
    throw error;
  }

  return data;
}

async function linkTelegramChat(
  supabase: SupabaseServiceClient,
  input: {
    code: string;
    message: TelegramMessage;
    updateId: number;
  },
) {
  const codeHash = hashLinkCode(input.code);
  const now = new Date().toISOString();
  const { data, error } = await supabase.rpc("claim_telegram_link", {
    p_code_hash: codeHash,
    p_first_name: input.message.from?.first_name ?? null,
    p_last_name: input.message.from?.last_name ?? null,
    p_metadata: toJson({
      telegramChatType: input.message.chat.type,
      telegramUpdateId: input.updateId,
    }),
    p_now: now,
    p_telegram_chat_id: input.message.chat.id,
    p_telegram_user_id: input.message.from?.id ?? null,
    p_username: input.message.from?.username ?? null,
  });

  if (error) throw error;

  const updatedLink = data[0];
  if (!updatedLink) return null;

  await writeAuditLog(supabase, {
    action: "telegram.linked",
    entity_id: updatedLink.id,
    entity_type: "telegram_link",
    metadata: toJson({
      telegramChatId: input.message.chat.id,
      telegramUpdateId: input.updateId,
      telegramUserId: input.message.from?.id ?? null,
    }),
    user_id: updatedLink.user_id,
  });

  return updatedLink;
}

async function getActiveTelegramLinkForUser(
  supabase: SupabaseServiceClient,
  userId: string,
) {
  const { data, error } = await supabase
    .from("telegram_links")
    .select("id, telegram_chat_id")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}

async function findTelegramLinkByChatId(
  supabase: SupabaseServiceClient,
  chatId: number,
) {
  const { data, error } = await supabase
    .from("telegram_links")
    .select("id, user_id")
    .eq("telegram_chat_id", chatId)
    .is("revoked_at", null)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}

async function getOrCreateTelegramThread(
  supabase: SupabaseServiceClient,
  input: {
    chatId: number;
    chatType: string;
    userId: string;
  },
) {
  const externalId = String(input.chatId);
  const existing = await findTelegramThread(supabase, externalId);

  if (existing) {
    return existing;
  }

  const { data, error } = await supabase
    .from("conversation_threads")
    .insert({
      channel: "telegram",
      external_id: externalId,
      metadata: toJson({
        telegramChatId: input.chatId,
        telegramChatType: input.chatType,
      }),
      title: "Telegram",
      user_id: input.userId,
    })
    .select("id, metadata, user_id")
    .single();

  if (!error) {
    return data;
  }

  if (!isUniqueViolation(error)) {
    throw error;
  }

  const retry = await findTelegramThread(supabase, externalId);

  if (!retry) {
    throw error;
  }

  return retry;
}

async function findTelegramThread(
  supabase: SupabaseServiceClient,
  externalId: string,
) {
  const { data, error } = await supabase
    .from("conversation_threads")
    .select("id, metadata, user_id")
    .eq("channel", "telegram")
    .eq("external_id", externalId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}

async function insertConversationMessage(
  supabase: SupabaseServiceClient,
  input: {
    content: string;
    metadata: Json;
    role: "assistant" | "user";
    threadId: string;
    userId: string;
  },
) {
  const { data, error } = await supabase
    .from("conversation_messages")
    .insert({
      content: input.content,
      metadata: input.metadata,
      role: input.role,
      thread_id: input.threadId,
      user_id: input.userId,
    })
    .select("id")
    .single();

  if (error) {
    throw error;
  }

  return data;
}

async function touchThread(
  supabase: SupabaseServiceClient,
  threadId: string,
  telegramDate: number,
) {
  const lastMessageAt = new Date(telegramDate * 1000).toISOString();
  const { error } = await supabase
    .from("conversation_threads")
    .update({
      last_message_at: lastMessageAt,
    })
    .eq("id", threadId);

  if (error) {
    throw error;
  }
}

function getEveSessionState(metadata: Json) {
  if (!metadata || Array.isArray(metadata) || typeof metadata !== "object") {
    return undefined;
  }

  const parsed = agentRespondRequestSchema.shape.eveSessionState.safeParse(
    metadata.eveSessionState,
  );
  return parsed.success ? parsed.data : undefined;
}

async function saveEveSessionState(
  supabase: SupabaseServiceClient,
  thread: { id: string; metadata: Json },
  eveSessionState: AgentRespondResponse["eveSessionState"],
) {
  const metadata =
    thread.metadata &&
    !Array.isArray(thread.metadata) &&
    typeof thread.metadata === "object"
      ? thread.metadata
      : {};
  const { error } = await supabase
    .from("conversation_threads")
    .update({
      metadata: toJson({ ...metadata, eveSessionState }),
    })
    .eq("id", thread.id);

  if (error) {
    throw error;
  }
}

async function ensureProfile(supabase: SupabaseServiceClient, userId: string) {
  const { error } = await supabase.from("profiles").upsert(
    {
      id: userId,
    },
    { onConflict: "id" },
  );

  if (error) {
    throw error;
  }
}

async function writeAuditLog(
  supabase: SupabaseServiceClient,
  log: TablesInsert<"audit_logs">,
) {
  const { error } = await supabase.from("audit_logs").insert(log);

  if (error) {
    throw error;
  }
}

function toJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value ?? {})) as Json;
}

function isUniqueViolation(error: unknown) {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "23505"
  );
}

function isValidTelegramSecret(secretToken: string | undefined) {
  const { TELEGRAM_WEBHOOK_SECRET } = parseServerEnv(process.env);

  if (!TELEGRAM_WEBHOOK_SECRET) {
    return true;
  }

  if (!secretToken) {
    return false;
  }

  const expected = Buffer.from(TELEGRAM_WEBHOOK_SECRET);
  const received = Buffer.from(secretToken);

  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
}
