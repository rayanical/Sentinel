import { describe, expect, test } from "bun:test";
import {
  chooseWalletMatch,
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
