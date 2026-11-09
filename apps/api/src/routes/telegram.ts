import { createHash, randomInt } from "node:crypto";
import { parseServerEnv } from "@sentinel/config";
import type { Json, TablesInsert } from "@sentinel/db";
import { Hono } from "hono";
import { z } from "zod";
import { createSupabaseServiceClient } from "../lib/supabase";
import type { ApiEnv } from "../types";

const LINK_CODE_LENGTH = 6;
const LINK_CODE_TTL_MINUTES = 15;
const LINK_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PROFILE_CACHE_MS = 30_000;
const PROFILE_CACHE_LIMIT = 500;
const telegramChatSchema = z.object({
  ok: z.literal(true),
  result: z.object({
    id: z.number().int(),
    type: z.literal("private"),
    first_name: z.string().optional(),
    last_name: z.string().optional(),
    username: z.string().optional(),
  }),
});
type TelegramProfile = {
  firstName: string | null;
  lastName: string | null;
  username: string | null;
};
const profileCache = new Map<
  string,
  { expiresAt: number; profile: TelegramProfile }
>();
type SupabaseServiceClient = ReturnType<typeof createSupabaseServiceClient>;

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
    const stored = {
      firstName: data?.first_name ?? null,
      lastName: data?.last_name ?? null,
      username: data?.username ?? null,
    };
    const profile =
      data?.telegram_chat_id != null
        ? ((await getTelegramProfile(c.get("userId"), data.telegram_chat_id)) ??
          stored)
        : stored;
    return c.json({
      connected: data?.telegram_chat_id != null,
      ...profile,
      linkedAt: data?.linked_at ?? null,
    });
  });

async function getTelegramProfile(
  userId: string,
  chatId: number,
): Promise<TelegramProfile | null> {
  const token = parseServerEnv(process.env).TELEGRAM_BOT_TOKEN;
  if (!token) return null;
  const key = `${userId}:${chatId}`;
  const cached = profileCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.profile;
  try {
    const response = await fetch(
      `https://api.telegram.org/bot${token}/getChat`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chatId }),
        signal: AbortSignal.timeout(3000),
      },
    );
    if (!response.ok) return null;
    const parsed = telegramChatSchema.safeParse(await response.json());
    if (!parsed.success || parsed.data.result.id !== chatId) return null;
    const chat = parsed.data.result;
    const profile = {
      firstName: chat.first_name ?? null,
      lastName: chat.last_name ?? null,
      username: chat.username ?? null,
    };
    if (profileCache.size >= PROFILE_CACHE_LIMIT) {
      const oldest = profileCache.keys().next().value;
      if (oldest !== undefined) profileCache.delete(oldest);
    }
    profileCache.set(key, {
      expiresAt: Date.now() + PROFILE_CACHE_MS,
      profile,
    });
    return profile;
  } catch {
    return null;
  }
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
