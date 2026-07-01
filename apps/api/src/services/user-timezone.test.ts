import { describe, expect, test } from "bun:test";
import {
  formatDateInTimezone,
  localMidnightIso,
  startOfWeek,
} from "./user-timezone";

describe("user timezone boundaries", () => {
  test("keeps the local date before UTC midnight rollover", () => {
    const now = new Date("2026-07-01T00:30:00Z");
    expect(formatDateInTimezone(now, "America/Los_Angeles")).toBe("2026-06-30");
  });

  test("resolves local midnight with daylight-saving offsets", () => {
    expect(localMidnightIso("2026-06-30", "America/Los_Angeles")).toBe(
      "2026-06-30T07:00:00.000Z",
    );
    expect(localMidnightIso("2026-01-15", "America/Los_Angeles")).toBe(
      "2026-01-15T08:00:00.000Z",
    );
  });

  test("uses Monday as the start of the local week", () => {
    expect(startOfWeek("2026-06-30")).toBe("2026-06-29");
  });
});
