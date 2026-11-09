import { expect, test } from "bun:test";
import { isPossibleDateOnlyWalletMatch } from "./wallet-evidence";

test("date-only Wallet evidence is possible only with matching merchant, amount and currency", () => {
  const transaction = {
    amount: 25,
    iso_currency_code: "USD",
    unofficial_currency_code: null,
    merchant_name: "Blue Bottle",
    name: "BLUE BOTTLE",
  };
  const event = { amount: 25, currency: "USD", merchant: "Blue Bottle Coffee" };
  expect(isPossibleDateOnlyWalletMatch({ transaction, event })).toBe(true);
  expect(
    isPossibleDateOnlyWalletMatch({
      transaction,
      event: { ...event, amount: 26 },
    }),
  ).toBe(false);
  expect(
    isPossibleDateOnlyWalletMatch({
      transaction,
      event: { ...event, currency: null },
    }),
  ).toBe(false);
  expect(
    isPossibleDateOnlyWalletMatch({
      transaction,
      event: { ...event, merchant: "Different Merchant" },
    }),
  ).toBe(false);
});
