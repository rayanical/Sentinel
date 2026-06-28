import { z } from "zod";

const serverEnvSchema = z.object({
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  DATABASE_URL: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  EVE_AGENT_URL: z.string().url().default("http://127.0.0.1:3000"),
  SENTINEL_AGENT_AUTH_SECRET: z.string().min(32).optional(),
  SENTINEL_API_URL: z.string().url().default("http://127.0.0.1:8787"),
  COMPOSIO_API_KEY: z.string().optional(),
  TAVILY_API_KEY: z.string().optional(),
  PLAID_CLIENT_ID: z.string().optional(),
  PLAID_SECRET: z.string().optional(),
  PLAID_ENV: z
    .enum(["sandbox", "development", "production"])
    .default("sandbox"),
  PLAID_WEBHOOK_URL: z.string().url().optional(),
  PLAID_WEBHOOK_PROCESSOR_TOKEN: z.string().min(32).optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_DEFAULT_CHAT_ID: z.string().optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().optional(),
});

export function parseServerEnv(env: Record<string, string | undefined>) {
  return serverEnvSchema.parse(env);
}
