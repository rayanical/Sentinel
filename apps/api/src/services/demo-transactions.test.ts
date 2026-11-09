import { expect, test } from "bun:test";
import {
  createDemoTransaction,
  DemoTransactionError,
} from "./demo-transactions";
import {
  hashWalletSecret,
  isDemoWalletSecretValid,
  isWalletSecretValid,
} from "./wallet-telemetry";

test("the separate simulator credential works only in enabled Sandbox mode", () => {
  const before = { ...process.env };
  try {
    const installation = {
      secret_hash: hashWalletSecret("shortcut"),
      demo_secret_hash: hashWalletSecret("simulator"),
    };
    process.env.PLAID_ENV = "sandbox";
    process.env.DEMO_TRANSACTIONS_ENABLED = "true";
    expect(isWalletSecretValid("shortcut", installation)).toBe(true);
    expect(isWalletSecretValid("simulator", installation)).toBe(true);
    expect(isDemoWalletSecretValid("simulator", installation)).toBe(true);
    expect(isDemoWalletSecretValid("shortcut", installation)).toBe(false);
    process.env.PLAID_ENV = "production";
    expect(isWalletSecretValid("simulator", installation)).toBe(false);
    expect(isDemoWalletSecretValid("simulator", installation)).toBe(false);
    expect(isWalletSecretValid("shortcut", installation)).toBe(true);
  } finally {
    for (const key of ["DEMO_TRANSACTIONS_ENABLED", "PLAID_ENV"]) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});

test("demo transaction creation is disabled by default and outside Sandbox", async () => {
  const before = { ...process.env };
  try {
    delete process.env.DEMO_TRANSACTIONS_ENABLED;
    process.env.PLAID_ENV = "sandbox";
    process.env.PROACTIVE_INVESTIGATIONS_ENABLED = "true";
    const input = {
      installationId: "installation",
      secret: "secret",
      merchant: "Cafe",
      amount: 1,
      currency: "USD",
    };
    await expect(createDemoTransaction(input)).rejects.toEqual(
      new DemoTransactionError("unavailable"),
    );
    process.env.DEMO_TRANSACTIONS_ENABLED = "true";
    process.env.PLAID_ENV = "production";
    await expect(createDemoTransaction(input)).rejects.toEqual(
      new DemoTransactionError("unavailable"),
    );
    process.env.PLAID_ENV = "sandbox";
    process.env.PROACTIVE_INVESTIGATIONS_ENABLED = "false";
    await expect(createDemoTransaction(input)).rejects.toEqual(
      new DemoTransactionError("unavailable"),
    );
  } finally {
    for (const key of [
      "DEMO_TRANSACTIONS_ENABLED",
      "PLAID_ENV",
      "PROACTIVE_INVESTIGATIONS_ENABLED",
    ]) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});
