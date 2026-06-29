import { describe, expect, test } from "bun:test";
import { calculate, calculatorInputSchema } from "../agent/tools/calculator";

describe("calculator", () => {
  test("returns inspectable raw and rounded arithmetic", () => {
    expect(calculate({ operation: "divide", left: 78_535, right: 52 })).toEqual(
      {
        operation: "divide",
        operands: { left: 78_535, right: 52 },
        precision: 2,
        rawResult: 1510.2884615384614,
        roundedResult: 1510.29,
      },
    );
  });

  test("calculates percentage difference and directional change", () => {
    expect(
      calculate({
        operation: "percentage_difference",
        left: 1399.48,
        right: 1510.29,
      }).roundedResult,
    ).toBe(7.62);
    expect(
      calculate({ operation: "percentage_change", left: 100, right: 75 })
        .roundedResult,
    ).toBe(-25);
  });

  test("rejects zero divisors, invalid baselines, and unbounded inputs", () => {
    expect(() => calculate({ operation: "divide", left: 1, right: 0 })).toThrow(
      "Cannot divide by zero",
    );
    expect(() =>
      calculate({ operation: "percentage_change", left: 0, right: 1 }),
    ).toThrow("non-zero starting value");
    expect(
      calculatorInputSchema.safeParse({
        operation: "add",
        left: Number.POSITIVE_INFINITY,
        right: 1,
      }).success,
    ).toBe(false);
  });
});
