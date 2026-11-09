import { describe, expect, test } from "bun:test";
import {
  chooseWalletMatch,
  isTrustworthyWalletMatch,
  pendingReplacementReasons,
  type WalletCandidate,
  type WalletObservation,
} from "./wallet-reconciliation";

const wallet: WalletObservation = {
  amount: 25,
  currency: "USD",
  id: "wallet-1",
  merchant: "Amazon",
  occurredAt: "2026-07-11T18:10:00.000Z",
};

function candidate(overrides: Partial<WalletCandidate> = {}): WalletCandidate {
  return {
    amount: 25,
    authorizedDatetime: "2026-07-11T18:11:00.000Z",
    currency: "USD",
    datetime: null,
    id: "transaction-1",
    merchant: "Amazon Marketplace",
    name: "AMZN Mktp",
    pending: true,
    ...overrides,
  };
}

describe("wallet transaction reconciliation", () => {
  test("provisionally matches a strong pending authorization", () => {
    const result = chooseWalletMatch(wallet, [candidate()]);
    expect(result.status).toBe("provisional");
    if (result.status !== "provisional") throw new Error("Expected match");
    expect(result.confidence).toBe("high");
    expect(result.match.reasons).toContain("amount_exact");
    expect(result.match.reasons).toContain("merchant_strong");
  });

  test("confirms a posted transaction without requiring a card mapping", () => {
    const result = chooseWalletMatch(wallet, [candidate({ pending: false })]);
    expect(result.status).toBe("matched");
  });

  test("refuses to guess between similarly ranked transactions", () => {
    const result = chooseWalletMatch(wallet, [
      candidate(),
      candidate({ id: "transaction-2" }),
    ]);
    expect(result.status).toBe("ambiguous");
  });

  test("does not match an initial authorization with a different amount", () => {
    const result = chooseWalletMatch(wallet, [candidate({ amount: 40 })]);
    expect(result.status).toBe("unmatched");
  });

  test("only trusts a unique strong authorization with exact currency and amount", () => {
    expect(
      isTrustworthyWalletMatch(wallet, "transaction-1", [candidate()]),
    ).toBe(true);
    expect(
      isTrustworthyWalletMatch(wallet, "transaction-1", [
        candidate({ merchant: null, name: "other" }),
      ]),
    ).toBe(false);
    expect(
      isTrustworthyWalletMatch(wallet, "transaction-1", [
        candidate({ currency: null }),
      ]),
    ).toBe(false);
    expect(
      isTrustworthyWalletMatch(wallet, "transaction-1", [
        candidate({ amount: 25.01 }),
      ]),
    ).toBe(false);
    expect(
      isTrustworthyWalletMatch(wallet, "transaction-1", [
        candidate({ authorizedDatetime: null, datetime: wallet.occurredAt }),
      ]),
    ).toBe(false);
    expect(
      isTrustworthyWalletMatch(wallet, "transaction-1", [
        candidate(),
        candidate({ id: "transaction-2", currency: null }),
      ]),
    ).toBe(false);
  });

  test("does not auto-verify a placeholder midnight authorization", () => {
    const midnightWallet = { ...wallet, occurredAt: "2026-07-11T00:02:00Z" };
    expect(
      isTrustworthyWalletMatch(midnightWallet, "transaction-1", [
        candidate({ authorizedDatetime: "2026-07-11T00:00:00Z" }),
      ]),
    ).toBe(false);
  });

  test("requires authorization within 15 minutes on either side", () => {
    for (const [authorizedDatetime, expected] of [
      ["2026-07-11T17:55:00.000Z", true],
      ["2026-07-11T18:25:00.000Z", true],
      ["2026-07-11T17:54:59.999Z", false],
      ["2026-07-11T18:25:00.001Z", false],
    ] as const) {
      expect(
        isTrustworthyWalletMatch(wallet, "transaction-1", [
          candidate({ authorizedDatetime }),
        ]),
      ).toBe(expected);
    }
  });

  test("preserves pending lineage when tips or holds change the final amount", () => {
    expect(pendingReplacementReasons(20, 24)).toEqual([
      "pending_replaced",
      "final_amount_delta:4",
    ]);
    expect(pendingReplacementReasons(100, 72.35)).toEqual([
      "pending_replaced",
      "final_amount_delta:-27.65",
    ]);
  });
});
