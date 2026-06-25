import { parseServerEnv } from "@sentinel/config";
import type { Database } from "@sentinel/db";
import { createSupabaseServerClient } from "@sentinel/db";
import { createClient } from "@supabase/supabase-js";

function getSupabaseEnv(env: NodeJS.ProcessEnv = process.env) {
  const { SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } =
    parseServerEnv(env);

  if (!SUPABASE_URL) {
    throw new Error("SUPABASE_URL is required");
  }

  return {
    anonKey: SUPABASE_ANON_KEY,
    serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY,
    url: SUPABASE_URL,
  };
}

export function createSupabaseAuthClient(env?: NodeJS.ProcessEnv) {
  const { anonKey, url } = getSupabaseEnv(env);

  if (!anonKey) {
    throw new Error("SUPABASE_ANON_KEY is required");
  }

  return createClient<Database>(url, anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export function createSupabaseServiceClient(env?: NodeJS.ProcessEnv) {
  const { serviceRoleKey, url } = getSupabaseEnv(env);

  if (!serviceRoleKey) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required");
  }

  return createSupabaseServerClient({ serviceRoleKey, url });
}
