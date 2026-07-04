import { describe, expect, test } from "bun:test";
import {
  completeInvestigationInputSchema,
  investigationResultSchema,
  startInvestigationInputSchema,
} from "@sentinel/schemas";

const result = {
  assessment: "likely_explained",
  confidence: "high",
  evidence: [
    {
      source: "gmail",
      signal: "reassuring",
      strength: "strong",
      fact: "A matching receipt exists.",
      rationale: "The receipt amount and date match the charge.",
    },
  ],
  sourceCoverage: [
    { source: "transaction", status: "queried", rationale: "Reviewed." },
    { source: "gmail", status: "queried", rationale: "Searched receipts." },
    {
      source: "calendar",
      status: "not_relevant",
      rationale: "No location question.",
    },
    { source: "web", status: "not_relevant", rationale: "Merchant was known." },
  ],
  contradictions: [],
  missingEvidence: [],
  summary: "The receipt matches the transaction.",
  recommendedNextStep: "Confirm the purchase if it looks familiar.",
} as const;

describe("investigation schemas", () => {
  test("are strict and bounded", () => {
    expect(
      startInvestigationInputSchema.safeParse({
        transactionId: crypto.randomUUID(),
        progressMessage: "I’ll look into that now.",
        userId: "attacker",
      }).success,
    ).toBeFalse();
    expect(
      startInvestigationInputSchema.safeParse({
        transactionId: crypto.randomUUID(),
        progressMessage: "x".repeat(161),
      }).success,
    ).toBeFalse();
    expect(
      startInvestigationInputSchema.safeParse({
        transactionId: crypto.randomUUID(),
        parentInvestigationId: crypto.randomUUID(),
        progressMessage: "I’m taking another look with the new context.",
      }).success,
    ).toBeFalse();
    expect(
      investigationResultSchema.safeParse({
        ...result,
        evidence: Array(31).fill(result.evidence[0]),
      }).success,
    ).toBeFalse();
    expect(
      investigationResultSchema.safeParse({
        ...result,
        summary: "x".repeat(1_501),
      }).success,
    ).toBeFalse();
  });

  test("requires exactly one coverage entry for every source", () => {
    expect(
      investigationResultSchema.safeParse({
        ...result,
        sourceCoverage: result.sourceCoverage.slice(0, 3),
      }).success,
    ).toBeFalse();
    expect(
      investigationResultSchema.safeParse({
        ...result,
        sourceCoverage: [
          ...result.sourceCoverage.slice(0, 3),
          result.sourceCoverage[0],
        ],
      }).success,
    ).toBeFalse();
  });

  test("completion accepts only the structured result", () => {
    expect(
      completeInvestigationInputSchema.safeParse({
        investigationId: crypto.randomUUID(),
        result,
      }).success,
    ).toBeTrue();
    expect(
      completeInvestigationInputSchema.safeParse({
        investigationId: crypto.randomUUID(),
        result,
        rawEmailBody: "secret",
      }).success,
    ).toBeFalse();
  });
});
