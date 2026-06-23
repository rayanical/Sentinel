import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";

export function createSupabaseServerClient(options: {
  url: string;
  serviceRoleKey: string;
}) {
  return createClient<Database>(options.url, options.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
