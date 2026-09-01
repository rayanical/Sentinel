import { describe, expect, test } from "bun:test";
import { normalizeWalletPayload } from "./wallet-telemetry";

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
