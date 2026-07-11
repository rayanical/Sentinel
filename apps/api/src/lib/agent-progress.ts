import type { createSupabaseServiceClient } from "./supabase";
import { sendTelegramMessage } from "./telegram";

export async function notifyAgentProgress(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  sessionId: string,
  message: string,
) {
  const { data: thread, error: threadError } = await supabase
    .from("conversation_threads")
    .select("id")
    .eq("user_id", userId)
    .eq("channel", "telegram")
    .contains("metadata", { eveSessionState: { sessionId } })
    .limit(1)
    .maybeSingle();

  // Background sessions are not attached to a user conversation and stay quiet.
  if (threadError || !thread) return false;

  const { data, error } = await supabase
    .from("telegram_links")
    .select("telegram_chat_id")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .not("linked_at", "is", null)
    .not("telegram_chat_id", "is", null)
    .order("linked_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || data?.telegram_chat_id == null) return false;
  return sendTelegramMessage(data.telegram_chat_id, message);
}
