import { parseServerEnv } from "@sentinel/config";
import type {
  InvestigationResearchObjective,
  PublicResearchInput,
} from "@sentinel/schemas";
import { publicResearchOutputSchema } from "@sentinel/schemas";
import { type TavilySearchResponse, tavily } from "@tavily/core";
import type { createSupabaseServiceClient } from "../lib/supabase";

const SEARCH_TIMEOUT_MS = 8_000;
type Supabase = ReturnType<typeof createSupabaseServiceClient>;

type Search = (
  query: string,
  options: {
    includeAnswer: false;
    includeImages: false;
    includeRawContent: false;
    maxResults: number;
    searchDepth: "basic";
    timeout: number;
    timeRange?: "day" | "week" | "month" | "year";
    topic: "finance" | "general";
  },
) => Promise<TavilySearchResponse>;

export class ResearchError extends Error {
  constructor(
    public readonly kind:
      | "conflict"
      | "database"
      | "not_found"
      | "not_configured"
      | "provider",
    message: string,
  ) {
    super(message);
  }
}

export async function preparePublicResearch(input: {
  request: PublicResearchInput;
  sessionId: string;
  supabase: Supabase;
  userId: string;
}) {
  if (input.request.mode === "general") {
    return { ...input.request, query: input.request.query };
  }

  const { data: investigation, error: investigationError } =
    await input.supabase
      .from("investigations")
      .select("id, transaction_id")
      .eq("id", input.request.investigationId)
      .eq("user_id", input.userId)
      .eq("eve_session_id", input.sessionId)
      .eq("status", "running")
      .maybeSingle();
  if (investigationError)
    throw new ResearchError("database", "Investigation lookup failed");
  if (!investigation?.transaction_id)
    throw new ResearchError("not_found", "Running investigation not found");

  const { data: transaction, error: transactionError } = await input.supabase
    .from("transactions")
    .select("merchant_name")
    .eq("id", investigation.transaction_id)
    .eq("user_id", input.userId)
    .is("removed_at", null)
    .maybeSingle();
  if (transactionError)
    throw new ResearchError("database", "Merchant lookup failed");
  const merchant = privacySafeMerchant(transaction?.merchant_name);
  if (!merchant)
    throw new ResearchError(
      "not_found",
      "No privacy-safe public merchant context is available",
    );

  return {
    ...input.request,
    query: investigationQuery(merchant, input.request.objective),
  };
}

export async function searchPublicResearch(
  input: Awaited<ReturnType<typeof preparePublicResearch>>,
  dependencies: { apiKey?: string; search?: Search } = {},
) {
  const apiKey =
    dependencies.apiKey?.trim() ??
    parseServerEnv(process.env).TAVILY_API_KEY?.trim();
  if (!apiKey)
    throw new ResearchError(
      "not_configured",
      "Public research is not configured",
    );
  const search = dependencies.search ?? tavily({ apiKey }).search;
  try {
    const response = await search(input.query, {
      includeAnswer: false,
      includeImages: false,
      includeRawContent: false,
      maxResults: input.maxResults,
      searchDepth: "basic",
      timeout: SEARCH_TIMEOUT_MS,
      topic: input.topic,
      ...(input.timeRange ? { timeRange: input.timeRange } : {}),
    });
    return sanitizeResearchResponse(input.mode, input.query, response);
  } catch (error) {
    if (error instanceof ResearchError) throw error;
    throw new ResearchError("provider", "Public research is unavailable");
  }
}

export function sanitizeResearchResponse(
  mode: PublicResearchInput["mode"],
  query: string,
  response: TavilySearchResponse,
) {
  const results = response.results
    .flatMap((result) => {
      const parsed = publicResearchOutputSchema.shape.results.element.safeParse(
        {
          title: cleanText(result.title, 200),
          url: result.url,
          snippet: cleanText(result.content, 1_200),
          score: Math.max(0, Math.min(1, result.score)),
          ...(result.publishedDate?.trim()
            ? { publishedDate: result.publishedDate.trim() }
            : {}),
        },
      );
      return parsed.success ? [parsed.data] : [];
    })
    .slice(0, 5);
  return publicResearchOutputSchema.parse({ mode, query, results });
}

function investigationQuery(
  merchant: string,
  objective: InvestigationResearchObjective,
) {
  const objectiveQuery = {
    merchant_legitimacy: "official website company legitimacy",
    merchant_presence: "official locations and service area",
    billing_conventions: "official billing descriptor charge naming",
    receipt_behavior: "official receipt and order confirmation practices",
  }[objective];
  return `${merchant} ${objectiveQuery}`;
}

function privacySafeMerchant(value: string | null | undefined) {
  if (!value) return null;
  const merchant = value
    .replace(/[^\p{L}\p{N}&.' -]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  if (merchant.length < 2 || /^[A-Z0-9]{8,}$/.test(merchant)) return null;
  return merchant;
}

function cleanText(value: string, maximumLength: number) {
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned.length <= maximumLength
    ? cleaned
    : `${cleaned.slice(0, maximumLength - 3).trimEnd()}...`;
}
