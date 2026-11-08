import { describe, expect, test } from "bun:test";
import {
  buildProactiveAgentRequest,
  isPrivateTelegramRecipient,
  isProactiveEligible,
  proactiveDedupeKey,
  shouldNotifyProactiveAssessment,
} from "./proactive-investigations";

describe("proactive transaction eligibility", () => {
  test("accepts pending and posted outflows", () => {
    expect(isProactiveEligible({ amount: 20, removed_at: null })).toBe(true);
    expect(isProactiveEligible({ amount: -20, removed_at: null })).toBe(false);
    expect(
      isProactiveEligible({
        amount: 20,
        removed_at: "2026-07-03T00:00:00Z",
      }),
    ).toBe(false);
  });

  test("deduplicates a posted replacement against its pending lineage", () => {
    expect(
      proactiveDedupeKey({
        metadata: { pendingTransactionId: "pending-plaid-id" },
        plaid_transaction_id: "posted-plaid-id",
      }),
    ).toBe("pending-plaid-id");
    expect(
      proactiveDedupeKey({
        metadata: {},
        plaid_transaction_id: "standalone-plaid-id",
      }),
    ).toBe("standalone-plaid-id");
  });

  test("notifies only assessments that need the user", () => {
    expect(shouldNotifyProactiveAssessment("concerning")).toBe(true);
    expect(shouldNotifyProactiveAssessment("needs_user_confirmation")).toBe(
      true,
    );
    expect(shouldNotifyProactiveAssessment("likely_explained")).toBe(false);
    expect(shouldNotifyProactiveAssessment("insufficient_evidence")).toBe(
      false,
    );
  });
});

describe("proactive execution boundary", () => {
  test("starts a fresh trusted Eve session for the exact transaction", () => {
    const request = buildProactiveAgentRequest({
      transaction_id: "transaction-123",
      user_id: "trusted-user",
    });
    expect(request.userId).toBe("trusted-user");
    expect(request.messageText).toContain("transaction-123");
    expect(request.messageText).toContain("Call start_investigation directly");
    expect(request.messageText).toContain(
      "do not call query_transactions to resolve it first",
    );
    expect(request).not.toHaveProperty("eveSessionState");
  });

  test("accepts only a user-owned private Telegram recipient", () => {
    expect(
      isPrivateTelegramRecipient({
        telegram_chat_id: 42,
        telegram_user_id: 42,
      }),
    ).toBe(true);
    expect(
      isPrivateTelegramRecipient({
        telegram_chat_id: -10042,
        telegram_user_id: 42,
      }),
    ).toBe(false);
  });
});
