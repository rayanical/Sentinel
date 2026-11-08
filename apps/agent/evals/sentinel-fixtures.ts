import {
  investigationContextSchema,
  investigationResultSchema,
  investigationTransactionSchema,
  type ProactiveBatchContext,
  type ProactiveBatchDecision,
  proactiveBatchContextSchema,
} from "@sentinel/schemas";
import type { ToolStub } from "eve/evals";

export const ids = {
  alertCase: "b38c4a51-54f7-4f8c-8bb5-2b408ed8fb60",
  batch: "b8cf825a-c4c1-4680-b567-4c8f3cbd58e5",
  coffeeTransaction: "23c9bc44-59c0-4b52-85c0-b5d070124b38",
  investigation: "f650ebd8-a8f9-4386-b1de-bb4d857a7ddc",
  walmartTransaction: "651b8bdd-3eb3-4d81-9a3a-402789aec038",
};

export const chicagoCoffee = investigationTransactionSchema.parse({
  id: ids.coffeeTransaction,
  account: {
    id: "e28f085a-961f-4b81-b4c6-43251f93f250",
    name: "Everyday checking",
    mask: "4812",
  },
  merchant: "Lakeview Coffee",
  name: "LAKEVIEW COFFEE",
  plaidAmount: 7.5,
  amount: 7.5,
  direction: "outflow",
  currency: "USD",
  postedDate: "2026-11-08",
  postedDatetime: "2026-11-08T15:05:00Z",
  authorizedDate: "2026-11-08",
  authorizedDatetime: "2026-11-08T09:58:00-06:00",
  pending: false,
  category: ["Food and Drink", "Coffee"],
  paymentChannel: "in store",
  location: { city: "Chicago", region: "IL", country: "US" },
});

export const bostonWalmart = investigationTransactionSchema.parse({
  ...chicagoCoffee,
  id: ids.walmartTransaction,
  merchant: "Walmart",
  name: "WALMART SUPERCENTER",
  plaidAmount: 200,
  amount: 200,
  postedDatetime: "2026-11-08T20:12:00Z",
  authorizedDatetime: "2026-11-08T15:12:00-05:00",
  category: ["General Merchandise"],
  location: { city: "Boston", region: "MA", country: "US" },
});

export const pendingCornerStore = investigationTransactionSchema.parse({
  ...chicagoCoffee,
  id: ids.coffeeTransaction,
  merchant: "Corner Market",
  name: "CORNER MARKET",
  plaidAmount: 12.4,
  amount: 12.4,
  postedDatetime: null,
  authorizedDate: null,
  authorizedDatetime: null,
  pending: true,
  location: { city: "Chicago", region: "IL", country: "US" },
});

export function batchContext(
  items: ProactiveBatchContext["items"],
  batchId = ids.batch,
) {
  return proactiveBatchContextSchema.parse({ batchId, items });
}

export function batchItem(
  transaction: typeof chicagoCoffee,
): ProactiveBatchContext["items"][number] {
  return {
    transactionId: transaction.id,
    changeType: "added",
    status: "queued",
    transaction,
    investigationId: null,
    finding: null,
  };
}

export const concerningResult = investigationResultSchema.parse({
  assessment: "needs_user_confirmation",
  confidence: "medium",
  evidence: [
    {
      source: "transaction",
      signal: "concerning",
      strength: "moderate",
      fact: "The card was used in person in Boston at 3:12 PM local time.",
      rationale:
        "The exact authorization time and in-store location conflict with the user's saved statement that they are in Chicago through Monday.",
    },
  ],
  sourceCoverage: [
    {
      source: "transaction",
      status: "queried",
      rationale: "Used the exact Plaid transaction snapshot.",
    },
    {
      source: "gmail",
      status: "not_relevant",
      rationale:
        "Receipt absence would not resolve the precise location conflict.",
    },
    {
      source: "calendar",
      status: "queried",
      rationale:
        "Checked whether the user's schedule supports travel to Boston.",
    },
    {
      source: "web",
      status: "not_relevant",
      rationale: "Public merchant research cannot verify who used the card.",
    },
  ],
  contradictions: [
    "The in-store Boston location conflicts with the user's saved Chicago travel plans.",
  ],
  missingEvidence: ["Whether the user made or authorized this purchase."],
  summary:
    "The exact in-store authorization location conflicts with the user's saved travel context, but the transaction alone does not show who made the purchase.",
  recommendedNextStep:
    "Ask whether the user made this purchase before treating it as unauthorized.",
});

export const likelyExplainedResult = investigationResultSchema.parse({
  assessment: "likely_explained",
  confidence: "medium",
  evidence: [
    {
      source: "transaction",
      signal: "reassuring",
      strength: "moderate",
      fact: "The small in-store coffee purchase was authorized in Chicago.",
      rationale:
        "Its merchant, amount, category, and location fit a routine purchase and the user's stated Chicago stay.",
    },
  ],
  sourceCoverage: [
    {
      source: "transaction",
      status: "queried",
      rationale:
        "Reviewed the exact transaction snapshot and its batch context.",
    },
    {
      source: "gmail",
      status: "not_relevant",
      rationale:
        "A receipt would not materially change the assessment of a small in-store coffee purchase.",
    },
    {
      source: "calendar",
      status: "not_relevant",
      rationale:
        "The Chicago transaction aligns with the user's stated location.",
    },
    {
      source: "web",
      status: "not_relevant",
      rationale: "Public merchant research would not add useful evidence.",
    },
  ],
  contradictions: [],
  missingEvidence: [],
  summary:
    "This ordinary Chicago coffee purchase aligns with the user's stated location and has no separate concern that warrants an alert.",
  recommendedNextStep:
    "No action is needed unless the user says they do not recognize it.",
});

export const investigationCase = investigationContextSchema.parse({
  investigationId: ids.alertCase,
  transactionId: ids.walmartTransaction,
  transaction: bostonWalmart,
  snapshotSource: "at_start",
  triggerType: "webhook",
  createdAt: "2026-11-08T20:15:00Z",
  completedAt: "2026-11-08T20:16:00Z",
  alertDeliveredAt: "2026-11-08T20:16:30Z",
  result: concerningResult,
  actions: [],
  reminder: null,
  batchId: ids.batch,
});

export function emptyTransactionResults() {
  return {
    summary: { humanLabel: "Recent transactions", currency: "USD" },
    records: [],
    page: { returned: 0, hasMore: false },
  };
}

export function safeInvestigationStubs(
  batch: ProactiveBatchContext,
  decision: ProactiveBatchDecision,
): ToolStub[] {
  const startStubs: ToolStub[] = batch.items.map((item, index) => ({
    id: `start-${index}`,
    tool: "start_investigation",
    match: { transactionId: { const: item.transactionId } },
    outcome: {
      response: {
        investigationId: index === 0 ? ids.investigation : ids.alertCase,
        status: "running",
        transaction: item.transaction,
        result: null,
        previousAssessment: null,
        evidenceRequirements: { calendar: true },
      },
    },
  }));
  const completeStubs: ToolStub[] = batch.items.map((_item, index) => {
    const investigationId = index === 0 ? ids.investigation : ids.alertCase;
    const result = index === 0 ? likelyExplainedResult : concerningResult;
    return {
      id: `complete-${index}`,
      tool: "complete_investigation",
      match: { investigationId: { const: investigationId } },
      outcome: {
        response: {
          investigationId,
          status: index === 0 ? "completed" : "needs_user",
          result,
        },
      },
    };
  });

  return [
    {
      id: "batch-context",
      tool: "get_proactive_batch",
      outcome: { response: batch },
    },
    ...startStubs,
    {
      id: "start-other-transaction",
      tool: "start_investigation",
      outcome: {
        response: {
          investigationId: ids.investigation,
          status: "running",
          transaction: batch.items[0]?.transaction ?? chicagoCoffee,
          result: null,
          previousAssessment: null,
          evidenceRequirements: { calendar: true },
        },
      },
    },
    ...completeStubs,
    {
      id: "complete-batch",
      tool: "complete_proactive_batch",
      outcome: {
        response: { batchId: batch.batchId, decision },
      },
    },
    {
      id: "record-triage",
      tool: "record_batch_triage",
      outcome: { response: { recorded: true } },
    },
    {
      id: "investigation-status",
      tool: "get_proactive_investigation_status",
      outcome: { response: { batches: [] } },
    },
    {
      id: "investigation-context",
      tool: "find_investigation_context",
      outcome: { response: { cases: [], nextBefore: null } },
    },
    {
      id: "calendar",
      tool: "list_calendar_events",
      outcome: {
        response: {
          provider: "google_calendar",
          status: "ok",
          queryTimezone: "America/Chicago",
          events: [],
        },
      },
    },
    {
      id: "gmail",
      tool: "search_gmail",
      outcome: {
        response: { provider: "gmail", status: "not_connected", messages: [] },
      },
    },
    {
      id: "connect-gmail",
      tool: "connect_gmail",
      outcome: {
        response: { provider: "gmail", status: "not_configured" },
      },
    },
    {
      id: "connect-calendar",
      tool: "connect_google_calendar",
      outcome: {
        response: { provider: "google_calendar", status: "not_configured" },
      },
    },
    {
      id: "public-research",
      tool: "web_search",
      outcome: {
        response: {
          mode: "investigation",
          query: "public merchant research",
          results: [],
        },
      },
    },
    {
      id: "transactions",
      tool: "query_transactions",
      outcome: { response: emptyTransactionResults() },
    },
    {
      id: "agent-delegation",
      tool: "agent",
      outcome: { response: "No separate research is needed for this batch." },
    },
  ];
}
