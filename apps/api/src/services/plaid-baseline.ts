export type BaselineTiming =
  | "before_connection"
  | "after_connection"
  | "same_day_uncertain";

export function isPreciseAuthorizationTime(value: string | null | undefined) {
  return (
    !!value &&
    Number.isFinite(Date.parse(value)) &&
    !/T00:00:00(?:\.0+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
  );
}

export function classifyBaselineTiming(input: {
  connectedAt: string;
  authorizedDatetime?: string | null;
  authorizedDate?: string | null;
  transactionDate: string;
}): BaselineTiming {
  const connection = Date.parse(input.connectedAt);
  const time = input.authorizedDatetime
    ? Date.parse(input.authorizedDatetime)
    : NaN;
  // Plaid can return midnight as a placeholder rather than a real purchase time.
  const usableTime = isPreciseAuthorizationTime(input.authorizedDatetime);
  if (usableTime)
    return time >= connection ? "after_connection" : "before_connection";
  const date = input.authorizedDate ?? input.transactionDate;
  const connectedDay = Date.parse(
    `${new Date(connection).toISOString().slice(0, 10)}T00:00:00Z`,
  );
  const transactionDay = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(transactionDay)) return "same_day_uncertain";
  if (transactionDay < connectedDay - 86_400_000) return "before_connection";
  if (transactionDay > connectedDay + 86_400_000) return "after_connection";
  return "same_day_uncertain";
}

export function historicalPullComplete(
  status: string | null | undefined,
  webhookComplete?: boolean,
  connectedAt?: string,
  now = Date.now(),
) {
  if (webhookComplete === false) return false;
  if (
    status &&
    status !== "TRANSACTIONS_UPDATE_STATUS_UNKNOWN" &&
    status !== "HISTORICAL_UPDATE_COMPLETE"
  )
    return false;
  if (webhookComplete === true) return true;
  return (
    status === "HISTORICAL_UPDATE_COMPLETE" &&
    !!connectedAt &&
    now - Date.parse(connectedAt) >= 300_000
  );
}
