import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createSupabaseServiceClient } from "../lib/supabase";
import { syncPlaidItem } from "./plaid-transaction-sync";
import type { stageProactiveInvestigationBatch } from "./proactive-investigations";
import { getWalletEvidence } from "./wallet-evidence";

test.skipIf(process.env.RUN_DATABASE_INTEGRATION !== "true")(
  "initial history is stored, only new or uncertain purchases enter the deferred batch",
  async () => {
    const db = createSupabaseServiceClient();
    const user = await db.auth.admin.createUser({
      email: `baseline-${randomUUID()}@example.invalid`,
      email_confirm: true,
    });
    if (user.error || !user.data.user)
      throw user.error ?? new Error("Cannot create fixture user");
    const uid = user.data.user.id;
    try {
      const profile = await db.from("profiles").upsert({ id: uid });
      if (profile.error) throw profile.error;
      const item = await db
        .from("plaid_items")
        .insert({
          user_id: uid,
          plaid_item_id: `test-${randomUUID()}`,
          created_at: "2026-11-09T15:00:00Z",
        })
        .select("id")
        .single();
      if (item.error) throw item.error;
      const secret = await db
        .from("plaid_item_secrets")
        .insert({ plaid_item_id: item.data.id, access_token: "fixture" });
      if (secret.error) throw secret.error;
      const accountId = `account-${randomUUID()}`;
      const account = {
        account_id: accountId,
        name: "Checking",
        type: "depository",
      };
      const txn = (
        id: string,
        date: string,
        time: string | null,
        extra: Record<string, unknown> = {},
      ) => ({
        account_id: accountId,
        transaction_id: id,
        amount: 12,
        date,
        authorized_date: date,
        authorized_datetime: time,
        name: id,
        iso_currency_code: "USD",
        pending: false,
        ...extra,
      });
      const page = (
        cursor: string,
        status: string,
        added: unknown[] = [],
        removed: unknown[] = [],
      ) => ({
        data: {
          accounts: [account],
          added,
          modified: [],
          removed,
          has_more: false,
          next_cursor: cursor,
          request_id: cursor,
          transactions_update_status: status,
        },
      });
      const queued: Array<Array<{ plaidTransactionId: string }>> = [];
      const enqueue = async (
        input: Parameters<typeof stageProactiveInvestigationBatch>[0],
      ) => {
        queued.push(input.transactions);
        return null;
      };
      const run = (response: unknown, historicalUpdateComplete?: boolean) =>
        syncPlaidItem(item.data.id, {
          supabase: db,
          incrementalWebhook: true,
          historicalUpdateComplete,
          enqueueProactiveBatch: enqueue,
          plaid: { transactionsSync: async () => response } as never,
        });
      await run(page("cursor-0", "NOT_READY"));
      await run(
        page("cursor-1", "INITIAL_UPDATE_COMPLETE", [
          txn("old", "2026-10-01", "2026-10-01T12:00:00Z"),
          txn("old-pending", "2026-10-02", "2026-10-02T12:00:00Z", {
            pending: true,
          }),
          txn("uncertain", "2026-11-09", null),
          txn("new", "2026-11-09", "2026-11-09T16:00:00Z"),
        ]),
      );
      expect(queued).toHaveLength(0);
      const before = await db
        .from("transactions")
        .select("plaid_transaction_id")
        .eq("user_id", uid)
        .is("removed_at", null);
      expect(before.data).toHaveLength(4);
      const walletInstallation = await db
        .from("wallet_installations")
        .insert({ user_id: uid, secret_hash: "fixture" })
        .select("id")
        .single();
      if (walletInstallation.error) throw walletInstallation.error;
      const wallet = await db
        .from("wallet_events")
        .insert({
          installation_id: walletInstallation.data.id,
          user_id: uid,
          event_key: "date-only-fixture",
          amount: 12,
          currency: "USD",
          merchant: "uncertain",
          occurred_at: "2026-11-09T16:00:00Z",
        })
        .select("id")
        .single();
      if (wallet.error) throw wallet.error;
      const uncertain = await db
        .from("transactions")
        .select("id")
        .eq("user_id", uid)
        .eq("plaid_transaction_id", "uncertain")
        .single();
      if (uncertain.error) throw uncertain.error;
      const evidence = await getWalletEvidence(db, {
        userId: uid,
        transactionId: uncertain.data.id,
      });
      expect(evidence?.hasTrustedMatch).toBe(false);
      expect(evidence?.observations).toContainEqual(
        expect.objectContaining({
          eventId: wallet.data.id,
          relation: "possible_match",
        }),
      );
      await run(page("cursor-1b", "HISTORICAL_UPDATE_COMPLETE"), false);
      expect(queued).toHaveLength(0);
      await run(page("cursor-2", "HISTORICAL_UPDATE_COMPLETE"), true);
      expect(queued).toHaveLength(1);
      expect(queued[0]?.map((x) => x.plaidTransactionId).sort()).toEqual([
        "new",
        "uncertain",
      ]);
      const completion = await db
        .from("plaid_items")
        .select("history_baseline_completed_at,sync_cursor")
        .eq("id", item.data.id)
        .single();
      expect(completion.data?.history_baseline_completed_at).toBeTruthy();
      expect(completion.data?.sync_cursor).toBe("cursor-2");
      await run(
        page(
          "cursor-3",
          "HISTORICAL_UPDATE_COMPLETE",
          [
            txn("old-posted", "2026-11-09", null, {
              pending_transaction_id: "old-pending",
            }),
            txn("after-bootstrap", "2026-11-09", "2026-11-09T17:00:00Z"),
            txn("late-history", "2026-09-01", null),
          ],
          [{ transaction_id: "old-pending" }],
        ),
      );
      expect(queued[1]?.map((x) => x.plaidTransactionId)).toEqual([
        "after-bootstrap",
      ]);
      const leased = await db
        .from("proactive_investigation_batches")
        .insert({
          user_id: uid,
          plaid_item_id: item.data.id,
          cursor_start_key: "lease-test",
          sync_key: "lease-test",
          status: "awaiting_delivery",
          lease_token: randomUUID(),
          lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
        })
        .select("id")
        .single();
      if (leased.error) throw leased.error;
      const claim = () =>
        db.rpc("claim_proactive_investigation_batch", {
          p_batch_id: leased.data.id,
          p_lease_token: randomUUID(),
          p_lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
        });
      const activeClaim = await claim();
      if (activeClaim.error) throw activeClaim.error;
      expect(activeClaim.data).toHaveLength(0);
      const expired = await db
        .from("proactive_investigation_batches")
        .update({
          lease_expires_at: new Date(Date.now() - 1_000).toISOString(),
        })
        .eq("id", leased.data.id);
      if (expired.error) throw expired.error;
      const recoveredClaim = await claim();
      if (recoveredClaim.error) throw recoveredClaim.error;
      expect(recoveredClaim.data).toHaveLength(1);
    } finally {
      const deleted = await db.auth.admin.deleteUser(uid);
      if (deleted.error)
        console.error("Failed to remove fixture user", deleted.error);
    }
  },
);
