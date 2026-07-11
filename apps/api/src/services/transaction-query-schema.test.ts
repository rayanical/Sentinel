import { describe, expect, test } from "bun:test";
import { transactionQuerySchema } from "@sentinel/schemas";

describe("transaction metric query contract", () => {
  test("accepts independent calendar grouping and total rate normalization", () => {
    expect(
      transactionQuerySchema.safeParse({
        operation: "aggregate",
        aggregate: { metrics: ["total"], timeGrain: "month" },
      }).success,
    ).toBe(true);
    expect(
      transactionQuerySchema.safeParse({
        operation: "aggregate",
        aggregate: { metrics: ["total"], ratePer: "week" },
      }).success,
    ).toBe(true);
  });

  test("rejects grouped rates and rates without a total", () => {
    expect(
      transactionQuerySchema.safeParse({
        operation: "aggregate",
        aggregate: { metrics: ["count"], ratePer: "week" },
      }).success,
    ).toBe(false);
    expect(
      transactionQuerySchema.safeParse({
        operation: "aggregate",
        aggregate: {
          groupBy: "merchant",
          metrics: ["total"],
          ratePer: "week",
        },
      }).success,
    ).toBe(false);
  });

  test("accepts cash flow without model-selected direction or arithmetic", () => {
    expect(
      transactionQuerySchema.safeParse({
        filters: { dateRange: { preset: "this_week" } },
        operation: "cash_flow",
      }).success,
    ).toBe(true);
    expect(
      transactionQuerySchema.safeParse({
        filters: { direction: "outflow" },
        operation: "cash_flow",
      }).success,
    ).toBe(false);
    expect(
      transactionQuerySchema.safeParse({
        aggregate: { metrics: ["total"] },
        operation: "cash_flow",
      }).success,
    ).toBe(false);
  });
});
