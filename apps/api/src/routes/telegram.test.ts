import { beforeEach, describe, expect, mock, test } from "bun:test";

const sentMessages: Array<{ chatId: number; text: string }> = [];
const auditLogs: Array<Record<string, unknown>> = [];
let supabaseCreations = 0;
let rpcResult: Array<{ id: string; user_id: string }> = [];
const claimedUpdates = new Set<number>();

mock.module("../lib/telegram", () => ({
  async sendTelegramMessage(chatId: number, text: string) {
    sentMessages.push({ chatId, text });
    return true;
  },
}));

mock.module("../lib/agent-response", () => ({
  async respondToAgentMessage() {
    throw new Error("private upstream failure details");
  },
}));

mock.module("../lib/supabase", () => ({
  createSupabaseServiceClient() {
    supabaseCreations += 1;
    return createFakeSupabase();
  },
}));

const { telegramWebhookRoutes } = await import("./telegram");

beforeEach(() => {
  sentMessages.length = 0;
  auditLogs.length = 0;
  supabaseCreations = 0;
  rpcResult = [];
  claimedUpdates.clear();
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
});

describe("Telegram webhook privacy boundary", () => {
  test("claims a valid link code even when the chat was linked before", async () => {
    rpcResult = [
      {
        id: "50000000-0000-4000-8000-000000000002",
        user_id: "10000000-0000-4000-8000-000000000002",
      },
    ];

    const response = await telegramWebhookRoutes.request("/", {
      body: JSON.stringify(update("private", "Z5E-G8N")),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "linked" });
    expect(sentMessages.at(-1)?.text).toContain("You're linked");
    expect(
      auditLogs.some(
        (entry) =>
          entry.action === "telegram.linked" &&
          entry.user_id === "10000000-0000-4000-8000-000000000002",
      ),
    ).toBe(true);
  });

  test("rejects non-private chats before link or database access", async () => {
    const response = await telegramWebhookRoutes.request("/", {
      body: JSON.stringify(update("supergroup")),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      replySent: true,
      status: "private_chat_required",
    });
    expect(supabaseCreations).toBe(0);
    expect(sentMessages[0]?.text).toContain("message me directly");
  });

  test("returns a safe reply and sanitized audit when the agent fails", async () => {
    const response = await telegramWebhookRoutes.request("/", {
      body: JSON.stringify(update("private")),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      replySent: true,
      status: "agent_unavailable",
    });
    expect(sentMessages.at(-1)?.text).toBe(
      "I'm having trouble checking that right now. Nothing changed.",
    );
    const failed = auditLogs.find(
      (entry) => entry.action === "agent.response.failed",
    );
    expect(failed).toBeDefined();
    expect(JSON.stringify(failed)).not.toContain("upstream failure");
  });

  test("acknowledges a retried update without processing it twice", async () => {
    const first = await telegramWebhookRoutes.request("/", {
      body: JSON.stringify(update("private")),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    expect(first.status).toBe(200);

    const messagesAfterFirst = sentMessages.length;
    const second = await telegramWebhookRoutes.request("/", {
      body: JSON.stringify(update("private")),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });

    expect(await second.json()).toMatchObject({ status: "duplicate" });
    expect(sentMessages).toHaveLength(messagesAfterFirst);
  });
});

function update(chatType: string, text = "hi") {
  return {
    message: {
      chat: { id: 6122550479, type: chatType },
      date: 1_782_528_000,
      from: { first_name: "Rayan", id: 6122550479 },
      message_id: 42,
      text,
    },
    update_id: 99,
  };
}

function createFakeSupabase() {
  return {
    async rpc() {
      return { data: rpcResult, error: null };
    },
    from(table: string) {
      if (table === "telegram_webhook_updates") {
        return {
          insert: async ({ update_id }: { update_id: number }) => {
            if (claimedUpdates.has(update_id)) {
              return { error: { code: "23505" } };
            }
            claimedUpdates.add(update_id);
            return { error: null };
          },
        };
      }
      if (table === "telegram_links") {
        const builder = {
          eq: () => builder,
          is: () => builder,
          maybeSingle: async () => ({
            data: {
              id: "50000000-0000-4000-8000-000000000001",
              user_id: "10000000-0000-4000-8000-000000000001",
            },
            error: null,
          }),
          select: () => builder,
        };
        return builder;
      }

      if (table === "conversation_threads") {
        const builder = {
          eq: () => builder,
          maybeSingle: async () => ({
            data: {
              id: "40000000-0000-4000-8000-000000000001",
              metadata: {},
              user_id: "10000000-0000-4000-8000-000000000001",
            },
            error: null,
          }),
          select: () => builder,
          update: () => ({ eq: async () => ({ error: null }) }),
        };
        return builder;
      }

      if (table === "conversation_messages") {
        return {
          insert: () => ({
            select: () => ({
              single: async () => ({
                data: { id: "60000000-0000-4000-8000-000000000001" },
                error: null,
              }),
            }),
          }),
        };
      }

      if (table === "audit_logs") {
        return {
          insert: async (value: Record<string, unknown>) => {
            auditLogs.push(value);
            return { error: null };
          },
        };
      }

      throw new Error(`Unexpected table ${table}`);
    },
  };
}
