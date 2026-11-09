import { parseServerEnv } from "@sentinel/config";
import { createSupabaseServiceClient } from "../lib/supabase";
import { searchGmail } from "./gmail";
import { isDemoWalletSecretValid } from "./wallet-telemetry";

export class DemoFixtureTimesError extends Error {
  constructor(public readonly kind: "unavailable" | "unauthorized") {
    super(kind);
  }
}

export async function getDemoFixtureTimes(input: {
  installationId: string;
  secret: string;
  supabase?: ReturnType<typeof createSupabaseServiceClient>;
  search?: typeof searchGmail;
}) {
  const env = parseServerEnv(process.env);
  if (!env.DEMO_TRANSACTIONS_ENABLED || env.PLAID_ENV !== "sandbox")
    throw new DemoFixtureTimesError("unavailable");

  const supabase = input.supabase ?? createSupabaseServiceClient();
  const { data: installation, error } = await supabase
    .from("wallet_installations")
    .select("user_id, demo_secret_hash, enabled")
    .eq("id", input.installationId)
    .maybeSingle();
  if (error) throw error;
  if (
    !installation?.enabled ||
    !isDemoWalletSecretValid(input.secret, installation)
  )
    throw new DemoFixtureTimesError("unauthorized");

  const search = input.search ?? searchGmail;
  const fixtures = [
    {
      key: "harbor",
      query: '"HM-804316"',
      subject: "Your Harbor Market receipt",
      body: "HM-804316",
    },
    {
      key: "allbirds",
      query: '"AB-582-019-463"',
      subject: "Your Allbirds store receipt",
      body: "AB-582-019-463",
    },
    {
      key: "united",
      query: 'subject:"Flight status update: UA 1664"',
      subject: "Flight status update: UA 1664 to Chicago",
      body: "UA 1664",
    },
  ] as const;
  const results = await Promise.all(
    fixtures.map(async (fixture) => {
      const result = await search(installation.user_id, {
        query: fixture.query,
        maxResults: 10,
      });
      const message =
        result.messages.find(
          (item) =>
            item.headerDate &&
            item.subject === fixture.subject &&
            item.body.includes(fixture.body),
        ) ?? result.messages.find((item) => item.headerDate ?? item.date);
      if (!message) return null;
      const timestamp = Date.parse(message.headerDate ?? message.date ?? "");
      return Number.isFinite(timestamp)
        ? new Date(timestamp).toISOString()
        : null;
    }),
  );
  return {
    harbor: results[0] ?? null,
    allbirds: results[1] ?? null,
    united: results[2] ?? null,
  };
}
