import { createBrowserClient } from "@supabase/ssr";
import { hasSupabaseBrowserConfig, webEnv } from "@/lib/env";

let browserClient: ReturnType<typeof createBrowserClient> | null = null;

export function getSupabaseBrowserClient() {
  if (!hasSupabaseBrowserConfig()) {
    throw new Error(
      "Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in the web environment.",
    );
  }

  browserClient ??= createBrowserClient(
    webEnv.supabaseUrl,
    webEnv.supabaseAnonKey,
  );

  return browserClient;
}
