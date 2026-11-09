import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { ApiEnv } from "../types";
import { createActivityRoutes } from "./activity";

describe("activity route", () => {
  test("reads only the authenticated user's records and batch items", async () => {
    const rows: Record<string, Record<string, unknown>[]> = {
      transactions: [
        {
          id: "own-transaction",
          user_id: "user-a",
          plaid_item_id: "item",
          created_at: "2026-01-03",
          date: "2026-01-03",
          removed_at: null,
        },
        {
          id: "baseline",
          user_id: "user-a",
          plaid_item_id: "item",
          created_at: "2026-01-01",
          date: "2026-01-01",
          removed_at: null,
        },
        {
          id: "baseline-live",
          user_id: "user-a",
          plaid_item_id: "item",
          created_at: "2026-01-01",
          date: "2026-01-02",
          removed_at: null,
          metadata: { baselineTiming: "after_connection" },
        },
        {
          id: "incomplete-live",
          user_id: "user-a",
          plaid_item_id: "incomplete",
          created_at: "2026-01-02",
          date: "2026-01-02",
          removed_at: null,
          metadata: { baselineTiming: "after_connection" },
        },
        {
          id: "incomplete-ambiguous",
          user_id: "user-a",
          plaid_item_id: "incomplete",
          created_at: "2026-01-02",
          date: "2026-01-02",
          removed_at: null,
          metadata: { baselineTiming: "same_day_uncertain" },
        },
        {
          id: "historical",
          user_id: "user-a",
          plaid_item_id: "item",
          created_at: "2026-01-03",
          date: "2026-01-01",
          removed_at: null,
          metadata: { baselineTiming: "before_connection" },
        },
        {
          id: "removed",
          user_id: "user-a",
          plaid_item_id: "item",
          created_at: "2026-01-03",
          removed_at: "2026-01-01",
        },
        {
          id: "other-transaction",
          user_id: "user-b",
          plaid_item_id: "item",
          created_at: "2026-01-03",
          removed_at: null,
        },
      ],
      plaid_items: [
        {
          id: "item",
          user_id: "user-a",
          history_baseline_completed_at: "2026-01-02",
        },
        {
          id: "incomplete",
          user_id: "user-a",
          history_baseline_completed_at: null,
        },
      ],
      wallet_events: [
        {
          id: "own-wallet",
          user_id: "user-a",
          matched_transaction_id: "own-transaction",
        },
        { id: "other-wallet", user_id: "user-b" },
      ],
      investigations: [
        { id: "own-case", user_id: "user-a", eve_session_id: "session" },
        { id: "second-case", user_id: "user-a", eve_session_id: "session" },
      ],
      proactive_investigation_batches: [
        {
          id: "own-batch",
          user_id: "user-a",
          eve_session_state: { sessionId: "session" },
        },
        { id: "other-batch", user_id: "user-b" },
      ],
      proactive_investigation_batch_items: [
        { batch_id: "own-batch", finding: { summary: "recorded" } },
        { batch_id: "other-batch", finding: { summary: "private" } },
      ],
      audit_logs: [
        {
          id: "own-event",
          user_id: "user-a",
          action: "agent.tool.gmail_search.completed",
          created_at: "2026-01-01",
          metadata: {
            sessionId: "session",
            status: "not_connected",
            query: "private",
          },
        },
        {
          id: "other-event",
          user_id: "user-b",
          action: "agent.tool.gmail_search.completed",
          metadata: { sessionId: "session" },
        },
        {
          id: "unrelated",
          user_id: "user-a",
          action: "agent.tool.gmail_draft.completed",
          metadata: { sessionId: "session" },
        },
      ],
    };
    const app = new Hono<ApiEnv>();
    app.use("*", async (c, next) => {
      c.set("userId", "user-a");
      await next();
    });
    app.route(
      "/",
      createActivityRoutes({
        createSupabase: () =>
          ({
            from(table: string) {
              let selected = rows[table] ?? [];
              const query = {
                select: () => query,
                eq: (key: string, value: unknown) => {
                  selected = selected.filter((row) =>
                    key === "metadata->>baselineTiming"
                      ? typeof row.metadata === "object" &&
                        row.metadata !== null &&
                        Reflect.get(row.metadata, "baselineTiming") === value
                      : row[key] === value,
                  );
                  return query;
                },
                is: (key: string, value: unknown) => {
                  selected = selected.filter((row) => row[key] === value);
                  return query;
                },
                not: async (
                  key: string,
                  _operator: string,
                  value: unknown,
                ) => ({
                  data: selected.filter((row) => row[key] !== value),
                  error: null,
                }),
                gt: (key: string, value: string) => {
                  selected = selected.filter(
                    (row) =>
                      typeof row[key] === "string" && String(row[key]) > value,
                  );
                  return query;
                },
                or: (filter: string) => {
                  if (filter.startsWith("created_at.gt.")) {
                    const cutoff = filter
                      .slice("created_at.gt.".length)
                      .split(",")[0];
                    selected = selected.filter(
                      (row) =>
                        (typeof row.metadata === "object" &&
                          row.metadata !== null &&
                          Reflect.get(row.metadata, "baselineTiming") ===
                            "after_connection") ||
                        (typeof row.created_at === "string" &&
                          row.created_at > cutoff),
                    );
                    return query;
                  }
                  selected = selected.filter(
                    (row) =>
                      !(
                        typeof row.metadata === "object" &&
                        row.metadata !== null &&
                        Reflect.get(row.metadata, "baselineTiming") ===
                          "before_connection"
                      ),
                  );
                  return query;
                },
                in: (key: string, values: unknown[]) => {
                  selected = selected.filter((row) =>
                    values.includes(
                      key === "metadata->>sessionId" &&
                        typeof row.metadata === "object" &&
                        row.metadata !== null
                        ? Reflect.get(row.metadata, "sessionId")
                        : row[key],
                    ),
                  );
                  return query;
                },
                order: () => query,
                limit: async () => ({ data: selected, error: null }),
              };
              return query;
            },
          }) as never,
      }),
    );

    const response = await app.request("/?userId=user-b");
    expect(response.status).toBe(200);
    const activity = await response.json();
    expect(activity.transactions.map((row: { id: string }) => row.id)).toEqual([
      "own-transaction",
      "incomplete-live",
      "baseline-live",
    ]);
    expect(activity.walletEvents).toEqual([
      {
        id: "own-wallet",
        user_id: "user-a",
        matched_transaction_id: "own-transaction",
      },
    ]);
    expect(
      activity.investigations.map((row: { id: string }) => row.id),
    ).toEqual(["own-case", "second-case"]);
    expect(activity.batchItems).toEqual([
      { batch_id: "own-batch", finding: { summary: "recorded" } },
    ]);
    expect(activity.toolEvents).toEqual([
      {
        id: "own-event",
        action: "agent.tool.gmail_search.completed",
        created_at: "2026-01-01",
        investigation_ids: [],
        batch_ids: ["own-batch"],
        status: "not_connected",
      },
    ]);
    expect(JSON.stringify(activity)).not.toContain("private");
    expect(JSON.stringify(activity)).not.toContain("session");
  });
});
