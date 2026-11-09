import { Hono } from "hono";
import { createSupabaseServiceClient } from "../lib/supabase";
import type { ApiEnv } from "../types";

const readToolActions = [
  "agent.tool.query_transactions.started",
  "agent.tool.query_transactions.completed",
  "agent.tool.query_transactions.failed",
  "agent.tool.gmail_search.completed",
  "agent.tool.gmail_search.failed",
  "agent.tool.calendar_list.completed",
  "agent.tool.calendar_list.failed",
  "agent.tool.public_research.completed",
  "agent.tool.public_research.failed",
];

function field(value: unknown, key: string): unknown {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Reflect.get(value, key)
    : undefined;
}

export function createActivityRoutes(dependencies?: {
  createSupabase?: typeof createSupabaseServiceClient;
}) {
  const createSupabase =
    dependencies?.createSupabase ?? createSupabaseServiceClient;

  return new Hono<ApiEnv>().get("/", async (c) => {
    const userId = c.get("userId");
    const db = createSupabase();
    const [items, walletEvents, investigations, batches] = await Promise.all([
      db
        .from("plaid_items")
        .select("id,history_baseline_completed_at")
        .eq("user_id", userId)
        .limit(1000),
      db
        .from("wallet_events")
        .select(
          "id,merchant,amount,currency,occurred_at,received_at,match_status,matched_transaction_id,match_confidence,city,region,country,place_label",
        )
        .eq("user_id", userId)
        .order("received_at", { ascending: false })
        .limit(100),
      db
        .from("investigations")
        .select(
          "id,transaction_id,status,trigger_type,assessment,confidence,summary,result,created_at,updated_at,completed_at,eve_session_id",
        )
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(100),
      db
        .from("proactive_investigation_batches")
        .select(
          "id,status,delivery_status,notification_decision,result_message,created_at,updated_at,completed_at,delivered_at,eve_session_state",
        )
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(100),
    ]);
    for (const result of [items, walletEvents, investigations, batches]) {
      if (result.error) throw result.error;
    }

    const transactionResults = await Promise.all(
      (items.data ?? []).map((item) => {
        const query = db
          .from("transactions")
          .select(
            "id,name,merchant_name,amount,iso_currency_code,date,datetime,pending,payment_channel,created_at",
          )
          .eq("user_id", userId)
          .eq("plaid_item_id", item.id)
          .is("removed_at", null)
          .or(
            "metadata->>baselineTiming.is.null,metadata->>baselineTiming.neq.before_connection",
          );
        const eligible = item.history_baseline_completed_at
          ? query.or(
              `created_at.gt.${item.history_baseline_completed_at},metadata->>baselineTiming.eq.after_connection`,
            )
          : query.eq("metadata->>baselineTiming", "after_connection");
        return eligible
          .order("date", { ascending: false })
          .order("created_at", { ascending: false })
          .limit(100);
      }),
    );
    for (const result of transactionResults)
      if (result.error) throw result.error;
    const transactions = transactionResults
      .flatMap((result) => result.data ?? [])
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          b.created_at.localeCompare(a.created_at),
      )
      .slice(0, 100);

    const batchIds = (batches.data ?? []).map((batch) => batch.id);
    const batchItems = batchIds.length
      ? await db
          .from("proactive_investigation_batch_items")
          .select(
            "batch_id,transaction_id,investigation_id,status,change_type,finding,created_at,updated_at",
          )
          .in("batch_id", batchIds)
          .order("created_at", { ascending: false })
          .limit(100)
      : { data: [], error: null };
    if (batchItems.error) throw batchItems.error;

    const sessions = new Map<
      string,
      { investigationIds: string[]; batchIds: string[] }
    >();
    function associate(
      sessionId: unknown,
      kind: "investigationIds" | "batchIds",
      id: string,
    ) {
      if (
        typeof sessionId !== "string" ||
        !sessionId ||
        sessionId === "unknown"
      )
        return;
      const association = sessions.get(sessionId) ?? {
        investigationIds: [],
        batchIds: [],
      };
      association[kind].push(id);
      sessions.set(sessionId, association);
    }
    for (const investigation of investigations.data ?? [])
      associate(
        investigation.eve_session_id,
        "investigationIds",
        investigation.id,
      );
    for (const batch of batches.data ?? [])
      associate(
        field(batch.eve_session_state, "sessionId"),
        "batchIds",
        batch.id,
      );
    const sessionIds = [...sessions.keys()];
    const audits = sessionIds.length
      ? await db
          .from("audit_logs")
          .select("id,action,created_at,metadata")
          .eq("user_id", userId)
          .in("action", readToolActions)
          .in("metadata->>sessionId", sessionIds)
          .order("created_at", { ascending: false })
          .limit(100)
      : { data: [], error: null };
    if (audits.error) throw audits.error;
    const toolEvents = (audits.data ?? []).flatMap((audit) => {
      const sessionId = field(audit.metadata, "sessionId");
      const association =
        typeof sessionId === "string" ? sessions.get(sessionId) : undefined;
      if (!association) return [];
      const status = field(audit.metadata, "status");
      return [
        {
          id: audit.id,
          action: audit.action,
          created_at: audit.created_at,
          investigation_ids:
            association.investigationIds.length === 1
              ? association.investigationIds
              : [],
          batch_ids: association.batchIds,
          status:
            status === "ok" || status === "not_connected" || status === "failed"
              ? status
              : null,
        },
      ];
    });

    return c.json({
      transactions,
      walletEvents: walletEvents.data ?? [],
      investigations: (investigations.data ?? []).map(
        ({ eve_session_id: _session, ...row }) => row,
      ),
      batches: (batches.data ?? []).map(
        ({ eve_session_state: _session, ...row }) => row,
      ),
      batchItems: batchItems.data ?? [],
      toolEvents,
    });
  });
}

export const activityRoutes = createActivityRoutes();
