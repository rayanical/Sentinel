const DEFAULT_API_URL = "http://localhost:8787";

export const webEnv = {
  apiUrl: (import.meta.env.VITE_API_URL || DEFAULT_API_URL).replace(/\/+$/, ""),
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY || "",
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL || "",
};

export function hasSupabaseBrowserConfig() {
  return Boolean(webEnv.supabaseUrl && webEnv.supabaseAnonKey);
}
