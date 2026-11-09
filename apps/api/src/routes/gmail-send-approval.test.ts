import { expect, test } from "bun:test";
import { signAgentToken } from "@sentinel/core";
import { createInternalGmailRoutes } from "./internal-gmail";

const secret = "test-agent-secret-that-is-long-enough";
const row = () => ({
  id: "approval",
  user_id: "user-a",
  draft_id: "draft",
  message_id: "original",
  chat_id: "42",
  telegram_message_id: "123",
  status: "pending",
});

function setup(current = "original") {
  const approval = row();
  let sent = 0;
  const db = {
    from(table: string) {
      if (table === "audit_logs")
        return { insert: async () => ({ error: null }) };
      if (table !== "gmail_send_approvals") throw new Error("Unexpected table");
      return {
        update(changes: Record<string, string>) {
          const filters: Record<string, string> = {};
          const q = {
            eq(key: string, value: string) {
              filters[key] = value;
              return q;
            },
            select() {
              return q;
            },
            async maybeSingle() {
              const matches = Object.entries(filters).every(
                ([key, value]) =>
                  approval[key as keyof typeof approval] === value,
              );
              if (!matches) return { data: null, error: null };
              Object.assign(approval, changes);
              return { data: { ...approval }, error: null };
            },
            // biome-ignore lint/suspicious/noThenProperty: Supabase query builders are awaitable.
            then(resolve: (value: unknown) => void) {
              if (
                Object.entries(filters).every(
                  ([key, value]) =>
                    approval[key as keyof typeof approval] === value,
                )
              )
                Object.assign(approval, changes);
              resolve({ error: null });
            },
          };
          return q;
        },
      };
    },
  };
  const app = createInternalGmailRoutes({
    createSupabase: () => db as never,
    getDraftMessageId: async () => current,
    sendDraft: async () => {
      sent++;
    },
  });
  return { app, approval, sent: () => sent };
}

async function post(
  app: ReturnType<typeof createInternalGmailRoutes>,
  userId: string,
  input: object,
) {
  const token = await signAgentToken(
    { audience: "sentinel-api", issuer: "sentinel-eve", userId },
    secret,
  );
  return app.request("/approve-send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });
}

test("send approval binds the user, Telegram message, and one-time button", async () => {
  process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
  const h = setup();
  const input = { approvalId: "approval", chatId: "42", messageId: "123" };
  expect((await post(h.app, "user-b", input)).status).toBe(409);
  expect(
    (await post(h.app, "user-a", { ...input, messageId: "124" })).status,
  ).toBe(409);
  expect(h.sent()).toBe(0);
  expect(await (await post(h.app, "user-a", input)).json()).toEqual({
    status: "sent",
  });
  expect((await post(h.app, "user-a", input)).status).toBe(409);
  expect(h.sent()).toBe(1);
});

test("a changed Gmail draft is never sent with an old button", async () => {
  process.env.SENTINEL_AGENT_AUTH_SECRET = secret;
  const h = setup("edited-message");
  const response = await post(h.app, "user-a", {
    approvalId: "approval",
    chatId: "42",
    messageId: "123",
  });
  expect(await response.json()).toEqual({ status: "changed" });
  expect(h.sent()).toBe(0);
});
