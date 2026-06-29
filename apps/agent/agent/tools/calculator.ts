import { defineTool } from "eve/tools";
import { z } from "zod";

const boundedNumber = z.number().finite().min(-1e15).max(1e15);

export const calculatorInputSchema = z
  .object({
    operation: z.enum([
      "add",
      "subtract",
      "multiply",
      "divide",
      "percentage_difference",
      "percentage_change",
    ]),
    left: boundedNumber,
    right: boundedNumber,
    precision: z.number().int().min(0).max(12).default(2),
  })
  .superRefine((value, ctx) => {
    if (value.operation === "divide" && value.right === 0) {
      ctx.addIssue({
        code: "custom",
        message: "Cannot divide by zero",
        path: ["right"],
      });
    }
    if (value.operation === "percentage_change" && value.left === 0) {
      ctx.addIssue({
        code: "custom",
        message: "Percentage change requires a non-zero starting value",
        path: ["left"],
      });
    }
  });

export const calculatorOutputSchema = z.object({
  operation: calculatorInputSchema.shape.operation,
  operands: z.object({ left: boundedNumber, right: boundedNumber }),
  precision: z.number().int().min(0).max(12),
  rawResult: z.number().finite(),
  roundedResult: z.number().finite(),
});

export function calculate(input: z.input<typeof calculatorInputSchema>) {
  const value = calculatorInputSchema.parse(input);
  let rawResult: number;
  switch (value.operation) {
    case "add":
      rawResult = value.left + value.right;
      break;
    case "subtract":
      rawResult = value.left - value.right;
      break;
    case "multiply":
      rawResult = value.left * value.right;
      break;
    case "divide":
      rawResult = value.left / value.right;
      break;
    case "percentage_difference": {
      const averageMagnitude =
        (Math.abs(value.left) + Math.abs(value.right)) / 2;
      rawResult =
        averageMagnitude === 0
          ? 0
          : (Math.abs(value.left - value.right) / averageMagnitude) * 100;
      break;
    }
    case "percentage_change":
      rawResult = ((value.right - value.left) / Math.abs(value.left)) * 100;
      break;
  }
  if (!Number.isFinite(rawResult) || Math.abs(rawResult) > 1e15)
    throw new Error("Calculation result is outside the supported range");
  const factor = 10 ** value.precision;
  const roundedResult =
    Math.round((rawResult + Number.EPSILON) * factor) / factor;
  return calculatorOutputSchema.parse({
    operation: value.operation,
    operands: { left: value.left, right: value.right },
    precision: value.precision,
    rawResult,
    roundedResult,
  });
}

export default defineTool({
  description:
    "Perform deterministic arithmetic for public benchmark conversions and cross-source comparisons. Percentage change treats left as the starting value and right as the new value. Percentage difference is the absolute difference divided by the average magnitude. Use query_transactions, not this calculator, for private financial totals and normalized time rates.",
  inputSchema: calculatorInputSchema,
  outputSchema: calculatorOutputSchema,
  execute(input) {
    return calculate(input);
  },
  toModelOutput(output) {
    return { type: "json", value: output };
  },
});
