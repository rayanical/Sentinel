import { afterEach, describe, expect, test } from "bun:test";
import { getAuthenticatedUserId } from "@sentinel/core";
import type { TelegramMessage } from "eve/channels/telegram";
import {
  recordTelegramSession,
  resolveTelegramMessage,
} from "../agent/lib/telegram_auth";

const originalFetch = globalThis.fetch;
const originalUrl = process.env.SUPABASE_URL;
const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const userId = "10000000-0000-4000-8000-000000000001";

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalUrl === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = originalUrl;
  if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
});

function message(text: string): TelegramMessage {
  return {
    attachments: [],
    caption: "",
    chat: { id: "42", type: "private" },
    from: { id: "42", isBot: false },
    messageId: "8",
    raw: {},
    text,
  };
}

describe("native Telegram identity", () => {
  test("binds a linked chat to the Sentinel user used by financial tools", async () => {
    process.env.SUPABASE_URL = "https://supabase.example";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
    globalThis.fetch = async () =>
      Response.json([{ user_id: userId, telegram_user_id: 42 }]);

    const result = await resolveTelegramMessage(
      message("What did I spend?"),
      async () => {},
    );

    expect(getAuthenticatedUserId(result?.auth)).toBe(userId);
    expect(result?.auth.principalId).toBe(userId);
  });

  test("refreshes Telegram profile details from a linked user's message", async () => {
    process.env.SUPABASE_URL = "https://supabase.example";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
    let updated: unknown;
    globalThis.fetch = async (_input, init) => {
      if (init?.method === "PATCH") {
        updated = JSON.parse(String(init.body));
        return new Response(null, { status: 204 });
      }
      return Response.json([
        {
          user_id: userId,
          telegram_user_id: 42,
          first_name: "Old",
          last_name: null,
          username: null,
        },
      ]);
    };
    const incoming = message("hello");
    incoming.from = { id: "42", isBot: false, firstName: "New" };

    const result = await resolveTelegramMessage(incoming, async () => {});

    expect(getAuthenticatedUserId(result?.auth)).toBe(userId);
    expect(updated).toMatchObject({ first_name: "New" });
  });

  test("claims an explicit setup code and confirms the link", async () => {
    process.env.SUPABASE_URL = "https://supabase.example";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
    const paths: string[] = [];
    globalThis.fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      paths.push(url);
      return Response.json(
        url.includes("claim_telegram_link")
          ? [{ id: "link", user_id: userId }]
          : null,
      );
    };
    const sent: string[] = [];

    const result = await resolveTelegramMessage(
      message("Z5E-G8N"),
      async (text) => {
        sent.push(text);
      },
    );

    expect(result).toBeNull();
    expect(paths.some((path) => path.includes("claim_telegram_link"))).toBe(
      true,
    );
    expect(paths.some((path) => path.includes("audit_logs"))).toBe(true);
    expect(sent[0]).toContain("All set!");
  });

  test("does not dispatch a group message", async () => {
    const group = {
      ...message("hello"),
      chat: { id: "42", type: "group" as const },
    };
    expect(await resolveTelegramMessage(group, async () => {})).toBeNull();
  });

  test("does not relink to another user when the prior session is unknown", async () => {
    process.env.SUPABASE_URL = "https://supabase.example";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
    const paths: string[] = [];
    globalThis.fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      paths.push(url);
      if (url.includes("link_code_hash"))
        return Response.json([{ user_id: userId }]);
      if (url.includes("telegram_chat_id")) {
        return Response.json([
          { user_id: "20000000-0000-4000-8000-000000000002" },
        ]);
      }
      return Response.json([]);
    };
    const sent: string[] = [];

    expect(
      await resolveTelegramMessage(message("Z5E-G8N"), async (text) => {
        sent.push(text);
      }),
    ).toBeNull();
    expect(paths.some((path) => path.includes("claim_telegram_link"))).toBe(
      false,
    );
    expect(sent[0]).toContain("couldn't safely relink");
  });

  test("does not reuse a different user's thread after its link was revoked", async () => {
    process.env.SUPABASE_URL = "https://supabase.example";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
    const paths: string[] = [];
    globalThis.fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      paths.push(url);
      if (url.includes("link_code_hash"))
        return Response.json([{ user_id: userId }]);
      if (url.includes("conversation_threads")) {
        return Response.json([
          { user_id: "20000000-0000-4000-8000-000000000002", metadata: {} },
        ]);
      }
      return Response.json([]);
    };
    const sent: string[] = [];

    expect(
      await resolveTelegramMessage(message("Z5E-G8N"), async (text) => {
        sent.push(text);
      }),
    ).toBeNull();
    expect(paths.some((path) => path.includes("claim_telegram_link"))).toBe(
      false,
    );
    expect(sent[0]).toContain("couldn't safely relink");
  });

  test("records the native session against the linked conversation", async () => {
    process.env.SUPABASE_URL = "https://supabase.example";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
    let stored: unknown;
    globalThis.fetch = async (_input, init) => {
      if (init?.method === "POST") {
        stored = JSON.parse(String(init.body));
        return Response.json(null);
      }
      return Response.json([]);
    };

    await recordTelegramSession({
      chatId: "42",
      sessionId: "eve-session",
      userId,
    });
    expect(stored).toMatchObject({
      channel: "telegram",
      external_id: "42",
      user_id: userId,
      metadata: {
        nativeTelegramSession: { version: 1, sessionId: "eve-session" },
      },
    });
  });
});
