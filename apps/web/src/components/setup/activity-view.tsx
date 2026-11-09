import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { webEnv } from "@/lib/env";
import "./activity-view.css";

const transaction = z.object({
  id: z.string(),
  name: z.string(),
  merchant_name: z.string().nullish(),
  amount: z.coerce.number(),
  iso_currency_code: z.string().nullish(),
  date: z.string(),
  datetime: z.string().nullish(),
  pending: z.boolean(),
  created_at: z.string(),
});
const wallet = z.object({
  id: z.string(),
  merchant: z.string().nullable(),
  amount: z.coerce.number(),
  currency: z.string().nullable(),
  occurred_at: z.string(),
  match_status: z.string(),
  matched_transaction_id: z.string().nullish(),
});
const investigation = z.object({
  id: z.string(),
  transaction_id: z.string(),
  status: z.string(),
  assessment: z.string().nullish(),
  summary: z.string().nullish(),
  result: z.unknown(),
  created_at: z.string(),
});
const batch = z.object({
  id: z.string(),
  status: z.string(),
  delivery_status: z.string().nullish(),
  delivered_at: z.string().nullish(),
  notification_decision: z.unknown(),
});
const item = z.object({
  batch_id: z.string(),
  transaction_id: z.string().nullish(),
  investigation_id: z.string().nullish(),
  status: z.string(),
  finding: z.unknown(),
});
const responseSchema = z.object({
  transactions: z.array(transaction),
  walletEvents: z.array(wallet),
  investigations: z.array(investigation),
  batches: z.array(batch),
  batchItems: z.array(item),
  toolEvents: z
    .array(
      z.object({
        id: z.string(),
        action: z.string(),
        investigation_ids: z.array(z.string()),
        status: z.string().nullable(),
      }),
    )
    .default([]),
});
const resultSchema = z.object({
  summary: z.string().optional(),
  evidence: z
    .array(z.object({ source: z.string(), fact: z.string() }))
    .optional(),
  sourceCoverage: z
    .array(z.object({ source: z.string(), status: z.string() }))
    .optional(),
});

function titleCase(value: string) {
  return value.replaceAll("_", " ").replace(/^./, (char) => char.toUpperCase());
}
function when(value: string) {
  const date = new Date(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(date);
  }
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(date);
}
function money(amount: number, currency: string | null | undefined) {
  try {
    const formatted = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currency || "USD",
    }).format(Math.abs(amount));
    return amount < 0 ? `+${formatted}` : formatted;
  } catch {
    return `${Math.abs(amount).toFixed(2)} ${currency ?? ""}`;
  }
}

export function ActivityView({
  token,
  userId,
}: Readonly<{ token: string; userId: string }>) {
  const [showAll, setShowAll] = useState(false);
  const activity = useQuery({
    queryKey: ["activity", userId],
    queryFn: async () => {
      const response = await fetch(`${webEnv.apiUrl}/v1/activity`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error("Unable to load activity");
      return responseSchema.parse(await response.json());
    },
    refetchInterval: 3000,
    refetchIntervalInBackground: false,
  });
  if (activity.isPending)
    return <p className="activity-empty">Loading activity…</p>;
  if (activity.isError || !activity.data)
    return (
      <p className="activity-empty">
        Couldn’t load activity.{" "}
        <button type="button" onClick={() => void activity.refetch()}>
          Try again
        </button>
      </p>
    );
  const {
    transactions,
    walletEvents,
    investigations,
    batches,
    batchItems,
    toolEvents,
  } = activity.data;
  const cards = [
    ...transactions.map((transaction) => ({
      kind: "bank" as const,
      at: transaction.datetime ?? transaction.date,
      transaction,
    })),
    ...walletEvents
      .filter(
        (event) =>
          !event.matched_transaction_id ||
          !transactions.some(
            (transaction) => transaction.id === event.matched_transaction_id,
          ),
      )
      .map((event) => ({
        kind: "wallet" as const,
        at: event.occurred_at,
        event,
      })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  if (!cards.length)
    return (
      <p className="activity-empty">
        New purchases will appear here as Sentinel receives them.
      </p>
    );
  return (
    <div className="activity-list">
      <div className="activity-live">
        <span /> Live activity <small>Updates every few seconds</small>
      </div>
      {cards.slice(0, showAll ? cards.length : 20).map((card) => {
        if (card.kind === "wallet")
          return (
            <article className="activity-card" key={`wallet-${card.event.id}`}>
              <div className="activity-card-header">
                <div>
                  <strong>{card.event.merchant || "Wallet purchase"}</strong>
                  <small>{when(card.at)}</small>
                </div>
                <b>{money(card.event.amount, card.event.currency)}</b>
              </div>
              <ol className="activity-steps">
                <li>Wallet purchase received</li>
                <li>
                  {card.event.matched_transaction_id
                    ? "Matched to a bank purchase"
                    : "Waiting for a bank match"}
                </li>
              </ol>
            </article>
          );
        const t = card.transaction;
        const match = walletEvents.find(
          (event) => event.matched_transaction_id === t.id,
        );
        const caseRecord = investigations.find(
          (entry) => entry.transaction_id === t.id,
        );
        const batchItem = batchItems.find(
          (entry) => entry.transaction_id === t.id,
        );
        const batchRecord = batches.find(
          (entry) => entry.id === batchItem?.batch_id,
        );
        const decision = z
          .object({
            kind: z.string(),
            investigationIds: z.array(z.string()).optional(),
          })
          .safeParse(batchRecord?.notification_decision);
        const alerted =
          batchRecord?.delivery_status === "delivered" &&
          decision.success &&
          caseRecord &&
          decision.data.investigationIds?.includes(caseRecord.id);
        const liveChecks = caseRecord
          ? toolEvents.filter(
              (event) =>
                event.investigation_ids.includes(caseRecord.id) &&
                !event.action.endsWith(".started"),
            )
          : [];
        const parsed = resultSchema.safeParse(
          caseRecord?.result ?? batchItem?.finding,
        );
        const result = parsed.success ? parsed.data : undefined;
        const sources = [
          ...new Set(
            result?.sourceCoverage
              ?.filter((entry) => entry.status === "queried")
              .map((entry) => entry.source) ??
              result?.evidence?.map((entry) => entry.source) ??
              [],
          ),
        ];
        return (
          <article className="activity-card" key={`bank-${t.id}`}>
            <div className="activity-card-header">
              <div>
                <strong>{t.merchant_name || t.name}</strong>
                <small>
                  {when(card.at)}
                  {t.pending ? " · Pending" : ""}
                </small>
              </div>
              <b>{money(t.amount, t.iso_currency_code)}</b>
            </div>
            <ol className="activity-steps">
              <li>Bank transaction received</li>
              {match && <li>Matched to Wallet</li>}
              {batchItem && (
                <li>
                  {batchItem.status === "queued"
                    ? batchRecord &&
                      ["staging", "queued", "running"].includes(
                        batchRecord.status,
                      ) &&
                      batchRecord.delivery_status !== "suppressed"
                      ? "Queued for review"
                      : "Review not completed"
                    : batchItem.status === "triaged" && !caseRecord
                      ? "Reviewed without a separate investigation"
                      : `Review: ${titleCase(batchItem.status)}`}
                </li>
              )}
              {caseRecord && (
                <li>Investigation: {titleCase(caseRecord.status)}</li>
              )}
              {caseRecord?.assessment && (
                <li>Assessment: {titleCase(caseRecord.assessment)}</li>
              )}
              {liveChecks.map((event) => {
                const source = event.action.includes("gmail_search")
                  ? "Gmail"
                  : event.action.includes("calendar_list")
                    ? "Calendar"
                    : event.action.includes("public_research")
                      ? "web research"
                      : "transactions";
                const status =
                  event.action.endsWith(".failed") || event.status === "failed"
                    ? "couldn’t be checked"
                    : event.status === "not_connected"
                      ? "not connected"
                      : "checked";
                return (
                  <li key={event.id}>
                    {titleCase(source)} {status}
                  </li>
                );
              })}
              {sources.length > 0 && (
                <li>Checked {sources.map(titleCase).join(", ")}</li>
              )}
              {alerted && (
                <li>
                  Telegram alert sent
                  {batchRecord.delivered_at
                    ? ` · ${when(batchRecord.delivered_at)}`
                    : ""}
                </li>
              )}
              {batchRecord?.delivery_status === "suppressed" && (
                <li>No Telegram alert sent</li>
              )}
            </ol>
            {(caseRecord?.summary || result?.summary) && (
              <p className="activity-summary">
                {caseRecord?.summary || result?.summary}
              </p>
            )}
            {result?.evidence?.length ? (
              <details className="activity-evidence">
                <summary>Evidence</summary>
                <ul>
                  {result.evidence.map((entry, index) => (
                    <li key={`${entry.source}-${index}`}>
                      <strong>{titleCase(entry.source)}:</strong> {entry.fact}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </article>
        );
      })}
      {cards.length > 20 && (
        <button
          className="activity-more"
          type="button"
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? "Show less" : "Show earlier activity"}
        </button>
      )}
    </div>
  );
}
