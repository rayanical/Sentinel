import type { Tables } from "@sentinel/db";
import type {
  AgentRespondRequest,
  AgentRespondResponse,
  AgentResponseIntent,
  AgentResponseTransaction,
} from "@sentinel/schemas";
import { createSupabaseServiceClient } from "./supabase";

const RECENT_TRANSACTION_LIMIT = 10;

type TransactionRow = Pick<
  Tables<"transactions">,
  | "amount"
  | "created_at"
  | "date"
  | "datetime"
  | "id"
  | "iso_currency_code"
  | "merchant_name"
  | "name"
  | "pending"
  | "unofficial_currency_code"
>;

export async function respondToAgentMessage(
  input: AgentRespondRequest,
): Promise<AgentRespondResponse> {
  const intent = detectIntent(input.messageText);

  if (intent === "fallback") {
    return {
      metadata: {
        intent,
        threadId: input.threadId,
      },
      reply:
        'I can help with latest transactions in this first slice. Try asking "show my latest transactions" or "which one was biggest?"',
    };
  }

  const transactions = await getRecentTransactions(input.userId);

  if (transactions.length === 0) {
    return {
      metadata: {
        intent,
        queryLimit: RECENT_TRANSACTION_LIMIT,
        threadId: input.threadId,
        transactionCount: 0,
        transactions: [],
      },
      reply:
        "I don't see any synced transactions yet. Once Plaid sync has data, I can pull the latest ones here.",
    };
  }

  if (intent === "biggest_transaction") {
    const selectedTransaction = selectLargestTransaction(transactions);

    return {
      metadata: {
        intent,
        queryLimit: RECENT_TRANSACTION_LIMIT,
        selectedTransaction,
        threadId: input.threadId,
        transactionCount: transactions.length,
        transactions,
      },
      reply: `Biggest one in the latest ${transactions.length}: ${selectedTransaction.label} for ${formatAmount(
        selectedTransaction.amount,
        selectedTransaction.currencyCode,
      )} on ${formatDate(selectedTransaction.date)}${
        selectedTransaction.pending ? " (pending)" : ""
      }.`,
    };
  }

  return {
    metadata: {
      intent,
      queryLimit: RECENT_TRANSACTION_LIMIT,
      threadId: input.threadId,
      transactionCount: transactions.length,
      transactions,
    },
    reply: `Here are the latest ${transactions.length} I found:\n${transactions
      .map(formatTransactionLine)
      .join("\n")}`,
  };
}

function detectIntent(messageText: string): AgentResponseIntent {
  const normalized = messageText.toLowerCase();

  if (
    /\b(biggest|largest)\b/.test(normalized) ||
    /most expensive/.test(normalized)
  ) {
    return "biggest_transaction";
  }

  if (
    /\b(transaction|transactions|charge|charges|spend|spending)\b/.test(
      normalized,
    ) &&
    /\b(latest|recent|show|list|last)\b/.test(normalized)
  ) {
    return "latest_transactions";
  }

  return "fallback";
}

async function getRecentTransactions(userId: string) {
  const supabase = createSupabaseServiceClient();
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
    .limit(RECENT_TRANSACTION_LIMIT);

  if (error) {
    throw error;
  }

  return data.map(mapTransaction);
}

function mapTransaction(transaction: TransactionRow): AgentResponseTransaction {
  return {
    amount: transaction.amount,
    currencyCode:
      transaction.iso_currency_code ?? transaction.unofficial_currency_code,
    date: transaction.date,
    datetime: transaction.datetime,
    id: transaction.id,
    label: transaction.merchant_name ?? transaction.name,
    pending: transaction.pending,
  };
}

function selectLargestTransaction(
  transactions: AgentResponseTransaction[],
): AgentResponseTransaction {
  return transactions.reduce((largest, transaction) =>
    Math.abs(transaction.amount) > Math.abs(largest.amount)
      ? transaction
      : largest,
  );
}

function formatTransactionLine(transaction: AgentResponseTransaction) {
  return `- ${formatDate(transaction.date)}: ${transaction.label} - ${formatAmount(
    transaction.amount,
    transaction.currencyCode,
  )}${transaction.pending ? " (pending)" : ""}`;
}

function formatDate(date: string) {
  const parsed = new Date(`${date}T00:00:00`);

  if (Number.isNaN(parsed.getTime())) {
    return date;
  }

  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
  }).format(parsed);
}

function formatAmount(amount: number, currencyCode: string | null) {
  const currency = currencyCode?.length === 3 ? currencyCode : "USD";
  const formatted = new Intl.NumberFormat("en-US", {
    currency,
    style: "currency",
  }).format(Math.abs(amount));

  return amount < 0 ? `+${formatted}` : formatted;
}
