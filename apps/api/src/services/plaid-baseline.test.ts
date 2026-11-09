import { expect, test } from "bun:test";
import {
  classifyBaselineTiming,
  historicalPullComplete,
} from "./plaid-baseline";

test("classifies authorization and uncertain date-only activity at the connection boundary", () => {
  const connectedAt = "2026-11-09T15:00:00Z";
  const transactionDate = "2026-11-09";
  expect(
    classifyBaselineTiming({
      connectedAt,
      transactionDate,
      authorizedDatetime: "2026-11-09T14:00:00Z",
    }),
  ).toBe("before_connection");
  expect(
    classifyBaselineTiming({
      connectedAt,
      transactionDate,
      authorizedDatetime: "2026-11-09T16:00:00Z",
    }),
  ).toBe("after_connection");
  expect(classifyBaselineTiming({ connectedAt, transactionDate })).toBe(
    "same_day_uncertain",
  );
  expect(
    classifyBaselineTiming({
      connectedAt,
      transactionDate,
      authorizedDatetime: "2026-11-09T00:00:00Z",
    }),
  ).toBe("same_day_uncertain");
  expect(
    classifyBaselineTiming({
      connectedAt,
      transactionDate,
      authorizedDatetime: "2026-11-09T00:00:00-05:00",
    }),
  ).toBe("same_day_uncertain");
  expect(
    classifyBaselineTiming({ connectedAt, transactionDate: "2026-11-07" }),
  ).toBe("before_connection");
  expect(
    classifyBaselineTiming({ connectedAt, transactionDate: "2026-11-08" }),
  ).toBe("same_day_uncertain");
  expect(
    classifyBaselineTiming({ connectedAt, transactionDate: "2026-11-10" }),
  ).toBe("same_day_uncertain");
  expect(
    classifyBaselineTiming({ connectedAt, transactionDate: "2026-11-11" }),
  ).toBe("after_connection");
});

test("uses the sync status before fallback webhook completion", () => {
  expect(historicalPullComplete("HISTORICAL_UPDATE_COMPLETE", true)).toBe(true);
  expect(historicalPullComplete("HISTORICAL_UPDATE_COMPLETE", false)).toBe(
    false,
  );
  expect(
    historicalPullComplete(
      "HISTORICAL_UPDATE_COMPLETE",
      undefined,
      "2026-11-09T15:00:00Z",
      Date.parse("2026-11-09T15:04:00Z"),
    ),
  ).toBe(false);
  expect(
    historicalPullComplete(
      "HISTORICAL_UPDATE_COMPLETE",
      undefined,
      "2026-11-09T15:00:00Z",
      Date.parse("2026-11-09T15:06:00Z"),
    ),
  ).toBe(true);
  expect(historicalPullComplete("INITIAL_UPDATE_COMPLETE", true)).toBe(false);
  expect(
    historicalPullComplete("TRANSACTIONS_UPDATE_STATUS_UNKNOWN", true),
  ).toBe(true);
  expect(historicalPullComplete(undefined)).toBe(false);
});
