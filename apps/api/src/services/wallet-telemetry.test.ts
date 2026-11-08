import { describe, expect, test } from "bun:test";
import {
  hashWalletSecret,
  ingestWalletEvent,
  normalizeWalletPayload,
} from "./wallet-telemetry";

describe("wallet telemetry normalization", () => {
  test("accepts the current Apple Shortcut dictionary shape", () => {
    const instant = new Date(Date.now() - 60_000);
    const shortcutTimestamp = new Date(instant.getTime() - 7 * 60 * 60 * 1_000)
      .toISOString()
      .replace("Z", "-07:00");

    expect(
      normalizeWalletPayload({
        amount: "$12.34",
        card: "Chase Sapphire",
        ip: "192.0.2.1",
        isLocked: "false",
        latitude: "37.7749",
        longitude: "-122.4194",
        merchant: "Blue Bottle",
        ssid: "Cafe WiFi",
        timestamp: shortcutTimestamp,
      }),
    ).toMatchObject({
      amount: 12.34,
      card: "Chase Sapphire",
      deviceLocked: false,
      latitude: 37.7749,
      longitude: -122.4194,
      merchant: "Blue Bottle",
      occurredAt: instant.toISOString(),
    });
  });

  test("rejects invalid money and impossible coordinates", () => {
    expect(() =>
      normalizeWalletPayload({
        amount: "free",
        timestamp: new Date().toISOString(),
      }),
    ).toThrow("Amount is invalid");
    expect(() =>
      normalizeWalletPayload({
        amount: 12,
        latitude: 100,
        timestamp: new Date().toISOString(),
      }),
    ).toThrow("Latitude is invalid");
  });
});

describe("duplicate wallet observations", () => {
  for (const initialStatus of ["unmatched", "matched"] as const) {
    test(`retry ${initialStatus === "unmatched" ? "reconciles an unmatched event" : "preserves an existing match"}`, async () => {
      const timestamp = new Date().toISOString();
      const event = {
        id: "wallet-1",
        user_id: "user-1",
        amount: 25,
        currency: "USD",
        merchant: "Amazon",
        occurred_at: timestamp,
        match_status: initialStatus,
        matched_transaction_id:
          initialStatus === "matched" ? "original-match" : null,
      };
      const transaction = {
        id: "transaction-1",
        amount: 25,
        iso_currency_code: "USD",
        merchant_name: "Amazon",
        name: "Amazon",
        pending: false,
        datetime: timestamp,
        authorized_datetime: timestamp,
      };
      const db = {
        from(table: string) {
          if (table === "wallet_installations") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "installation-1",
                      user_id: "user-1",
                      enabled: true,
                      secret_hash: hashWalletSecret("secret"),
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === "transactions") {
            const query = {
              select: () => query,
              eq: () => query,
              is: () => query,
              or: () => query,
              order: () => query,
              range: async () => ({ data: [transaction], error: null }),
            };
            return query;
          }
          if (table !== "wallet_events")
            throw new Error(`Unexpected table: ${table}`);
          return {
            upsert: () => ({
              select: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
            select: () => {
              const query = {
                eq: () => query,
                single: async () => ({ data: event, error: null }),
                maybeSingle: async () => ({ data: event, error: null }),
              };
              return query;
            },
            update: (changes: object) => ({
              eq: async () => {
                Object.assign(event, changes);
                return { error: null };
              },
            }),
          };
        },
      };
      const result = await ingestWalletEvent({
        installationId: "installation-1",
        payload: {
          amount: 25,
          currency: "USD",
          merchant: "Amazon",
          timestamp,
          eventId: "retry-1",
        },
        secret: "secret",
        supabase: db as unknown as Parameters<
          typeof ingestWalletEvent
        >[0]["supabase"],
      });

      expect(result).toEqual({ duplicate: true, eventId: null });
      expect(event.match_status).toBe("matched");
      expect(event.matched_transaction_id).toBe(
        initialStatus === "matched" ? "original-match" : "transaction-1",
      );
    });
  }
});
