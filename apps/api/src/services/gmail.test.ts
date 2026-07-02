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
          search: async (input) => {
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
