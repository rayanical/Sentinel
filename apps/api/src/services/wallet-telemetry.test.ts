import { describe, expect, test } from "bun:test";
import { normalizeWalletPayload } from "./wallet-telemetry";

describe("wallet telemetry normalization", () => {
  test("accepts the current Apple Shortcut dictionary shape", () => {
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
        timestamp: "2026-07-11T10:30:12.123-07:00",
      }),
    ).toMatchObject({
      amount: 12.34,
      card: "Chase Sapphire",
      deviceLocked: false,
      latitude: 37.7749,
      longitude: -122.4194,
      merchant: "Blue Bottle",
      occurredAt: "2026-07-11T17:30:12.123Z",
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
