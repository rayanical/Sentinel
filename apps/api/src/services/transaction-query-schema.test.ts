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
});
