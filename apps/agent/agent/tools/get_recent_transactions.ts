import { parseServerEnv } from "@sentinel/config";
import { createSupabaseServerClient } from "@sentinel/db";
import { defineTool } from "eve/tools";
import { z } from "zod";

export default defineTool({
  description:
    "Return recent synced transactions for a user from Sentinel's Supabase store.",
  inputSchema: z.object({
    userId: z.string().min(1),
    limit: z.number().int().min(1).max(50).default(10),
  }),
  async execute({ userId, limit }) {
    const supabase = createAgentSupabaseClient();
    const { data, error } = await supabase
      .from("transactions")
      .select(
        "id, amount, date, datetime, created_at, iso_currency_code, unofficial_currency_code, merchant_name, name, pending",
      )
      .eq("user_id", userId)
      .is("removed_at", null)
      .order("date", { ascending: false, nullsFirst: false })
      .order("datetime", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false, nullsFirst: false })
      .limit(limit);

    if (error) {
      throw error;
    }

    return {
      userId,
      transactions: data.map((transaction) => ({
        amount: transaction.amount,
        currencyCode:
          transaction.iso_currency_code ?? transaction.unofficial_currency_code,
        date: transaction.date,
        datetime: transaction.datetime,
        id: transaction.id,
        label: transaction.merchant_name ?? transaction.name,
        pending: transaction.pending,
      })),
    };
  },
});

function createAgentSupabaseClient() {
  const { SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } = parseServerEnv(
    process.env,
  );

  if (!SUPABASE_URL) {
    throw new Error("SUPABASE_URL is required");
  }

  if (!SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is required");
  }

  return createSupabaseServerClient({
    serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY,
    url: SUPABASE_URL,
  });
}
