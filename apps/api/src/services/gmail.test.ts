import { describe, expect, test } from "bun:test";
import {
  classifyGmailError,
  isActiveGmailAccount,
  projectGmailMessage,
  projectGmailResponse,
  searchGmail,
} from "./gmail";

const encoded = (value: string) => Buffer.from(value).toString("base64url");

describe("Gmail evidence projection", () => {
  test("decodes plain MIME bodies and attachment metadata", () => {
    expect(
      projectGmailMessage({
        id: "message-1",
        threadId: "thread-1",
        labelIds: ["INBOX"],
        payload: {
          headers: [
            { name: "Subject", value: "Your receipt" },
            { name: "From", value: "Store <receipt@example.com>" },
            { name: "To", value: "User <user@example.com>" },
          ],
          mimeType: "multipart/mixed",
          parts: [
            { mimeType: "text/plain", body: { data: encoded("Paid $10.00") } },
            {
              filename: "receipt.pdf",
              mimeType: "application/pdf",
              body: { attachmentId: "opaque", size: 123 },
            },
          ],
        },
      }),
    ).toMatchObject({
      messageId: "message-1",
      subject: "Your receipt",
      body: "Paid $10.00",
      attachments: [
        { filename: "receipt.pdf", mimeType: "application/pdf", size: 123 },
      ],
    });
  });

  test("prefers plain text in nested multipart/alternative without duplication", () => {
    const message = projectGmailMessage({
      id: "id",
      payload: {
        mimeType: "multipart/mixed",
        parts: [
          {
            mimeType: "multipart/alternative",
            parts: [
              { mimeType: "text/plain", body: { data: encoded("Plain copy") } },
              {
                mimeType: "text/html",
                body: { data: encoded("<p>HTML copy</p>") },
              },
            ],
          },
        ],
      },
    });
    expect(message?.body).toBe("Plain copy");
    expect(message?.body).not.toContain("HTML copy");
  });

  test("uses readable HTML fallback while removing tracking and raw markup", () => {
    const raw =
      '<html><body><p>Order <strong>confirmed</strong>.</p><a href="https://shop.example/order">View order</a><img width="1" height="1" src="https://tracker.example/pixel?id=secret"><script>steal()</script></body></html>';
    const encodedBody = encoded(raw);
    const message = projectGmailMessage({
      id: "id",
      payload: { mimeType: "text/html", body: { data: encodedBody } },
    });
    expect(message?.body).toContain("Order confirmed");
    expect(message?.body).toContain("https://shop.example/order");
    expect(message?.body).not.toMatch(
      /tracker|pixel|<html|<img|steal|${encodedBody}/,
    );
  });

  test("caps projected results at ten", () => {
    const output = projectGmailResponse(
      {
        data: {
          messages: Array.from({ length: 15 }, (_, index) => ({
            id: `m-${index}`,
            text: "body",
          })),
        },
      },
      10,
    );
    expect(output.messages).toHaveLength(10);
  });

  test("supports provider-decoded bodies, contacts, and attachments", () => {
    expect(
      projectGmailMessage({
        messageId: "provider-message",
        sender: { name: "Store", email: "store@example.com" },
        recipients: [{ name: "User", address: "user@example.com" }],
        messageText: "Already decoded body",
        attachments: [
          {
            fileName: "invoice.pdf",
            mime_type: "application/pdf",
            size: 42,
            attachmentId: "must-not-leak",
          },
        ],
      }),
    ).toMatchObject({
      from: "Store <store@example.com>",
      to: ["User <user@example.com>"],
      body: "Already decoded body",
      attachments: [
        { filename: "invoice.pdf", mimeType: "application/pdf", size: 42 },
      ],
    });
  });

  test("sanitizes provider-decoded HTML bodies and normalizes Gmail timestamps", () => {
    const message = projectGmailMessage({
      id: "decoded-html",
      internalDate: "1782892800000",
      body: '<p>Paid <strong>$42</strong></p><img src="https://track.test/pixel">',
    });

    expect(message?.body).toBe("Paid $42");
    expect(message?.body).not.toMatch(/<p|track|pixel/);
    expect(message?.date).toBe("2026-07-01T08:00:00.000Z");
  });
});

describe("Gmail provider boundary", () => {
  test("binds Composio user and fixed Gmail authority", async () => {
    let call: unknown;
    const output = await searchGmail(
      "trusted-user",
      { query: "from:store after:2026/06/01", maxResults: 5 },
      {
        env: { COMPOSIO_API_KEY: "key" },
        client: {
          findActiveConnection: async () => true,
          connect: async () => ({}),
          execute: async (input) => {
            call = input;
            return { messages: [] };
          },
        },
      },
    );
    expect(call).toMatchObject({
      actionSlug: "GMAIL_FETCH_EMAILS",
      userId: "sentinel:trusted-user",
      arguments: {
        user_id: "me",
        include_payload: true,
        max_results: 5,
        include_spam_trash: false,
      },
    });
    expect(output.messages).toEqual([]);
  });

  test.each([
    [
      { response: { status: 429, data: { code: "RATE_LIMITED" } } },
      "rate_limited",
    ],
    [{ cause: { code: "CONNECTED_ACCOUNT_NOT_FOUND" } }, "not_connected"],
    [{ code: "TOOL_NOT_FOUND" }, "tool_missing"],
  ] as const)("classifies structured errors", (error, expected) => {
    expect(classifyGmailError(error)).toBe(expected);
  });

  test("requires the active connection to match Gmail and its auth config", () => {
    const active = {
      status: "ACTIVE",
      authConfig: { id: "gmail-config" },
      toolkit: { slug: "GMAIL" },
    };

    expect(isActiveGmailAccount(active, "gmail-config")).toBe(true);
    expect(isActiveGmailAccount(active, "other-config")).toBe(false);
    expect(
      isActiveGmailAccount(
        { ...active, toolkit: { slug: "GOOGLECALENDAR" } },
        "gmail-config",
      ),
    ).toBe(false);
  });
});

const draftInput = {
  investigationId: "33333333-3333-4333-8333-333333333333",
  purpose: "refund_request" as const,
  recipient: { kind: "user_provided" as const, email: "support@store.example" },
  subject: "Refund request for the duplicate order",
  body: "Hello, I would like help reviewing the duplicate charge described in my receipt.",
};

describe("Gmail draft boundary", () => {
  test("creates only a draft for the canonical provider user", async () => {
    const { createGmailDraft } = await import("./gmail");
    const calls: unknown[] = [];
    const output = await createGmailDraft("trusted-user", draftInput, {
      env: { COMPOSIO_API_KEY: "key" },
      client: {
        findActiveConnection: async () => true,
        connect: async () => ({}),
        execute: async (input) => {
          calls.push(input);
          return { successful: true, data: { id: "draft-123" } };
        },
      },
    });
    expect(output).toEqual({
      provider: "gmail",
      status: "created",
      draftId: "draft-123",
    });
    expect(calls).toEqual([
      {
        actionSlug: "GMAIL_CREATE_EMAIL_DRAFT",
        userId: "sentinel:trusted-user",
        arguments: {
          recipient_email: "support@store.example",
          subject: draftInput.subject,
          body: draftInput.body,
          is_html: false,
          user_id: "me",
        },
      },
    ]);
  });

  test("fetches source evidence and verifies the exact address before draft creation", async () => {
    const { createGmailDraft } = await import("./gmail");
    const slugs: string[] = [];
    const output = await createGmailDraft(
      "trusted-user",
      {
        ...draftInput,
        recipient: {
          kind: "gmail_evidence",
          email: "support@store.example",
          messageId: "receipt-id",
        },
      },
      {
        env: { COMPOSIO_API_KEY: "key" },
        client: {
          findActiveConnection: async () => true,
          connect: async () => ({}),
          execute: async (input) => {
            slugs.push(input.actionSlug);
            expect(input.userId).toBe("sentinel:trusted-user");
            return slugs.length === 1
              ? {
                  data: {
                    id: "receipt-id",
                    from: "Store support <support@store.example>",
                    to: ["user@example.com"],
                    body: "Receipt evidence",
                  },
                }
              : { data: { draft_id: "verified-draft" } };
          },
        },
      },
    );
    expect(slugs).toEqual([
      "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
      "GMAIL_CREATE_EMAIL_DRAFT",
    ]);
    expect(output).toMatchObject({
      status: "created",
      draftId: "verified-draft",
    });
  });

  test("rejects an invented recipient without calling the draft action", async () => {
    const { createGmailDraft, GmailDraftRecipientError } = await import(
      "./gmail"
    );
    const slugs: string[] = [];
    await expect(
      createGmailDraft(
        "trusted-user",
        {
          ...draftInput,
          recipient: {
            kind: "gmail_evidence",
            email: "invented@store.example",
            messageId: "receipt-id",
          },
        },
        {
          env: { COMPOSIO_API_KEY: "key" },
          client: {
            findActiveConnection: async () => true,
            connect: async () => ({}),
            execute: async (input) => {
              slugs.push(input.actionSlug);
              return {
                data: {
                  id: "receipt-id",
                  from: "support@store.example",
                  to: [],
                  body: "Receipt",
                },
              };
            },
          },
        },
      ),
    ).rejects.toBeInstanceOf(GmailDraftRecipientError);
    expect(slugs).toEqual(["GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID"]);
  });

  test("reports compose authorization and unknown results without claiming a draft exists", async () => {
    const { createGmailDraft } = await import("./gmail");
    const client = {
      findActiveConnection: async () => true,
      connect: async () => ({}),
      execute: async () => {
        throw Object.assign(new Error("insufficient authentication scopes"), {
          code: "PERMISSION_DENIED",
        });
      },
    };
    expect(
      await createGmailDraft("user", draftInput, {
        env: { COMPOSIO_API_KEY: "key" },
        client,
      }),
    ).toEqual({ provider: "gmail", status: "authorization_required" });
    expect(
      await createGmailDraft("user", draftInput, {
        env: { COMPOSIO_API_KEY: "key" },
        client: {
          ...client,
          execute: async () => ({ successful: true, data: {} }),
        },
      }),
    ).toEqual({ provider: "gmail", status: "unknown" });
  });
});
