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
  WALLET_TELEMETRY_PUBLIC_URL: z.string().url().optional(),
  WALLET_SHORTCUT_DOWNLOAD_URL: z.string().url().optional(),
  WALLET_GEOCODING_PROVIDER: z
    .enum(["disabled", "nominatim"])
    .default("disabled"),
  COMPOSIO_API_KEY: z.string().optional(),
  COMPOSIO_GOOGLE_CALENDAR_AUTH_CONFIG_ID: z.string().optional(),
  COMPOSIO_GOOGLE_CALENDAR_CALLBACK_URL: z.string().url().optional(),
  COMPOSIO_GOOGLE_CALENDAR_LIST_EVENTS_ACTION: z
    .string()
    .default("GOOGLECALENDAR_EVENTS_LIST"),
  COMPOSIO_GMAIL_AUTH_CONFIG_ID: z.string().optional(),
  COMPOSIO_GMAIL_CALLBACK_URL: z.string().url().optional(),
  COMPOSIO_GMAIL_FETCH_EMAILS_ACTION: z.string().default("GMAIL_FETCH_EMAILS"),
  COMPOSIO_GMAIL_FETCH_MESSAGE_ACTION: z
    .string()
    .default("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID"),
  COMPOSIO_GMAIL_CREATE_DRAFT_ACTION: z
    .string()
    .default("GMAIL_CREATE_EMAIL_DRAFT"),
  TAVILY_API_KEY: z.string().optional(),
  PLAID_CLIENT_ID: z.string().optional(),
  PLAID_SECRET: z.string().optional(),
  PLAID_ENV: z
    .enum(["sandbox", "development", "production"])
    .default("sandbox"),
  PLAID_WEBHOOK_URL: z.string().url().optional(),
  PLAID_WEBHOOK_PROCESSOR_TOKEN: z.string().min(32).optional(),
  DEMO_TRANSACTIONS_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  PROACTIVE_INVESTIGATIONS_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_WEBHOOK_SECRET_TOKEN: z.string().optional(),
});

export function parseServerEnv(env: Record<string, string | undefined>) {
  return serverEnvSchema.parse(env);
}
