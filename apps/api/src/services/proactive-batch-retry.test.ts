import { expect, test } from "bun:test";
import { retryUserProactiveBatch } from "./proactive-investigations";

test("only the owner can requeue a failed, undecided batch", async () => {
  const row = {
    id: "batch",
    user_id: "user",
    status: "failed",
    notification_decision: null,
    attempts: 3,
  };
  const logs: unknown[] = [];
  const db = {
    from(table: string) {
      if (table === "audit_logs")
        return {
          insert: async (value: unknown) => {
            logs.push(value);
            return { error: null };
          },
        };
      return {
        update(values: Record<string, unknown>) {
          const filters: Record<string, unknown> = {};
          const query = {
            eq(k: string, v: unknown) {
              filters[k] = v;
              return query;
            },
            is(k: string, v: unknown) {
              filters[k] = v;
              return query;
            },
            select() {
              return query;
            },
            async maybeSingle() {
              if (
                !Object.entries(filters).every(
                  ([k, v]) => row[k as keyof typeof row] === v,
                )
              )
                return { data: null, error: null };
              Object.assign(row, values);
              return { data: { id: row.id }, error: null };
            },
          };
          return query;
        },
      };
    },
  };
  expect(
    await retryUserProactiveBatch({
      batchId: "batch",
      userId: "other",
      supabase: db as never,
    }),
  ).toBeNull();
  expect(row.attempts).toBe(3);
  expect(
    await retryUserProactiveBatch({
      batchId: "batch",
      userId: "user",
      supabase: db as never,
    }),
  ).toEqual({ batchId: "batch", status: "queued" });
  expect(row.attempts).toBe(0);
  expect(logs).toHaveLength(1);
  expect(
    await retryUserProactiveBatch({
      batchId: "batch",
      userId: "user",
      supabase: db as never,
    }),
  ).toBeNull();
});
