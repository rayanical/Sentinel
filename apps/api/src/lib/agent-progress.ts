import type { createSupabaseServiceClient } from "./supabase";

export async function notifyAgentProgress(
  _supabase: ReturnType<typeof createSupabaseServiceClient>,
  _userId: string,
  _sessionId: string,
  _message: string,
) {
  // Native Telegram sessions are not mapped to API conversation threads yet.
  return false;
}
