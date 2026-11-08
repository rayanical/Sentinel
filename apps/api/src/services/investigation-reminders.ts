import { investigationMetadataSchema } from "@sentinel/schemas";
import { sendInvestigationAlert } from "../lib/native-telegram";
import { createSupabaseServiceClient } from "../lib/supabase";
import {
  getOwnedInvestigationContext,
  markInvestigationReminderDelivered,
} from "./investigations";
import { toJson, writeAuditLog } from "./plaid-items";
import { resolvePrivateTelegramChat } from "./proactive-investigations";

type Supabase = ReturnType<typeof createSupabaseServiceClient>;

export async function drainInvestigationReminders(
  input: {
    now?: Date;
    limit?: number;
    supabase?: Supabase;
    send?: typeof sendInvestigationAlert;
    resolveChat?: typeof resolvePrivateTelegramChat;
  } = {},
) {
  const supabase = input.supabase ?? createSupabaseServiceClient();
  const now = input.now ?? new Date();
  const { data, error } = await supabase
    .from("investigations")
    .select("id, user_id, metadata")
    .in("status", ["completed", "needs_user"])
    .lte("metadata->case->reminder->>dueAt", now.toISOString())
    .is("metadata->case->reminder->>deliveredAt", null)
    .order("created_at", { ascending: true })
    .limit(Math.min(Math.max(input.limit ?? 5, 1), 20));
  if (error) throw error;
  const results = [];
  for (const row of data ?? []) {
    const metadata = investigationMetadataSchema.parse(row.metadata ?? {});
    const reminder = metadata.case?.reminder;
    if (
      !reminder ||
      reminder.deliveredAt ||
      Date.parse(reminder.dueAt) > now.getTime()
    )
      continue;
    try {
      const context = await getOwnedInvestigationContext({
        supabase,
        userId: row.user_id,
        investigationId: row.id,
      });
      const chatId = await (input.resolveChat ?? resolvePrivateTelegramChat)(
        supabase,
        row.user_id,
      );
      if (chatId == null) {
        results.push({
          investigationId: row.id,
          status: "unavailable" as const,
        });
        continue;
      }
      const tx = context.transaction;
      const amount = `${tx.amount.toFixed(2)}${tx.currency ? ` ${tx.currency}` : ""}`;
      const message = `You asked me to check back on the ${amount} ${tx.direction === "outflow" ? "charge" : "transaction"} at ${tx.merchant ?? tx.name} from ${tx.authorizedDate ?? tx.postedDate}. Do you recognize it, want me to investigate further, or need more time?`;
      const sent = await (input.send ?? sendInvestigationAlert)({
        chatId,
        deliveryId: reminder.id,
        deliveryKind: "reminder",
        investigationId: row.id,
        transactionId: context.transactionId,
        message,
        result: context.result,
        userId: row.user_id,
      });
      if (!sent) throw new Error("Reminder delivery was unavailable");
      await markInvestigationReminderDelivered({
        supabase,
        userId: row.user_id,
        investigationId: row.id,
        reminderId: reminder.id,
        deliveredAt: now.toISOString(),
      });
      await writeAuditLog(supabase, {
        user_id: row.user_id,
        action: "investigation.reminder.delivered",
        entity_type: "investigation",
        entity_id: row.id,
        metadata: toJson({ reminderId: reminder.id }),
      });
      results.push({ investigationId: row.id, status: "delivered" as const });
    } catch {
      results.push({ investigationId: row.id, status: "failed" as const });
    }
  }
  return results;
}
