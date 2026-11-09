import { describe, expect, test } from "bun:test";
import { DemoTransactionError } from "../services/demo-transactions";
import { makeDemoTransactionRoutes } from "./demo-transactions";

describe("demo transaction endpoint", () => {
  test("passes only validated transaction details and Wallet identity to the service", async () => {
    let received: unknown;
    const app = makeDemoTransactionRoutes(async (input) => {
      received = input;
      return "accepted";
    });
    const response = await app.request("/installation/demo-transactions", {
      method: "POST",
      headers: {
        authorization: "Bearer wallet-secret",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        merchant: " Coffee Shop ",
        amount: 12.34,
        currency: "USD",
        merchantWebsite: "https://example.com",
      }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      ok: true,
      source: "plaid_sandbox",
      status: "accepted",
    });
    expect(received).toEqual({
      installationId: "installation",
      secret: "wallet-secret",
      merchant: "Coffee Shop",
      amount: 12.34,
      currency: "USD",
      merchantWebsite: "https://example.com",
    });
  });

  test("rejects missing credentials and invalid or identity-bearing input", async () => {
    let called = false;
    const app = makeDemoTransactionRoutes(async () => {
      called = true;
      return "accepted";
    });
    const post = (body: unknown, authorization?: string) =>
      app.request("/installation/demo-transactions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(authorization ? { authorization } : {}),
        },
        body: JSON.stringify(body),
      });
    expect(
      (await post({ merchant: "Cafe", amount: 1, currency: "USD" })).status,
    ).toBe(401);
    for (const body of [
      { merchant: "Cafe", amount: -1, currency: "USD" },
      { merchant: "Cafe", amount: 1.001, currency: "USD" },
      { merchant: "Cafe", amount: 1, currency: "usd" },
      { merchant: "Cafe", amount: 1, currency: "USD", userId: "other" },
      {
        merchant: "Cafe",
        amount: 1,
        currency: "USD",
        merchantWebsite: "http://example.com",
      },
    ])
      expect((await post(body, "Bearer secret")).status).toBe(400);
    expect(called).toBe(false);
  });

  test("reports a created transaction when webhook firing fails", async () => {
    const app = makeDemoTransactionRoutes(async () => "created_webhook_failed");
    const response = await app.request("/installation/demo-transactions", {
      method: "POST",
      headers: {
        authorization: "Bearer secret",
        "content-type": "application/json",
      },
      body: JSON.stringify({ merchant: "Cafe", amount: 1, currency: "USD" }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      ok: true,
      source: "plaid_sandbox",
      status: "created_webhook_failed",
    });
  });

  test("maps authorization, configuration, and item failures", async () => {
    for (const [kind, status] of [
      ["unavailable", 404],
      ["unauthorized", 401],
      ["no_item", 409],
    ] as const) {
      const app = makeDemoTransactionRoutes(async () => {
        throw new DemoTransactionError(kind);
      });
      const response = await app.request("/installation/demo-transactions", {
        method: "POST",
        headers: {
          authorization: "Bearer secret",
          "content-type": "application/json",
        },
        body: JSON.stringify({ merchant: "Cafe", amount: 1, currency: "USD" }),
      });
      expect(response.status).toBe(status);
    }
  });
});
