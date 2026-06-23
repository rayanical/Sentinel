import type {
  RiskAssessment,
  Transaction,
  UserContext,
} from "@sentinel/schemas";

export function assessTransactionRisk(
  transaction: Transaction,
  context: UserContext,
): RiskAssessment {
  const reasons: string[] = [];

  if (
    transaction.city &&
    context.currentCity &&
    transaction.city.toLowerCase() !== context.currentCity.toLowerCase()
  ) {
    reasons.push(
      `Charge city ${transaction.city} differs from current city ${context.currentCity}.`,
    );
  }

  const score = Math.min(100, reasons.length * 35);

  return {
    level: score >= 70 ? "high" : score >= 35 ? "medium" : "low",
    score,
    reasons,
    requiresUserConfirmation: score >= 35,
  };
}
