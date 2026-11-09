import { parseServerEnv } from "@sentinel/config";
import type {
  InvestigationResearchObjective,
  PublicResearchInput,
} from "@sentinel/schemas";
import { publicResearchOutputSchema } from "@sentinel/schemas";
import { type TavilySearchResponse, tavily } from "@tavily/core";
import { CountryCode, type PlaidApi } from "plaid";
import { createPlaidClient } from "../lib/plaid";
import type { createSupabaseServiceClient } from "../lib/supabase";
import {
  getOwnedInvestigationContext,
  InvestigationError,
} from "./investigations";
import { signSupportRecipientEvidence } from "./support-recipient-evidence";

const SEARCH_TIMEOUT_MS = 8_000;
const MAX_SUPPORT_EMAIL_CANDIDATES = 10;
type Supabase = ReturnType<typeof createSupabaseServiceClient>;
type SupportObjective =
  | "institution_dispute_support"
  | "merchant_refund_support";
type SupportResearchInput = Extract<
  PublicResearchInput,
  { mode: "investigation" }
> & { objective: SupportObjective };
type SupportPurpose = "bank_dispute" | "refund_request";

type SupportEvidenceScope = {
  investigationId: string;
  officialDomain: string | null;
  purpose: SupportPurpose;
  userId: string;
};

type PreparedResearch = {
  mode: PublicResearchInput["mode"];
  query: string;
  maxResults: number;
  topic: "finance" | "general";
  timeRange?: "day" | "week" | "month" | "year";
  progressMessage?: string;
  searchDomains?: string[];
  supportEvidence?: SupportEvidenceScope;
};

type Search = (
  query: string,
  options: {
    includeAnswer: false;
    includeImages: false;
    includeRawContent: false | "text";
    includeDomains?: string[];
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
  plaid?: Pick<PlaidApi, "institutionsGetById" | "itemGet">;
}) {
  const request = input.request;
  if (request.mode === "general") {
    return { ...request, query: request.query };
  }

  const objective = request.objective;
  if (isSupportObjective(objective)) {
    const supportRequest: SupportResearchInput = { ...request, objective };
    return prepareSupportResearch({ ...input, request: supportRequest });
  }

  const { data: investigation, error: investigationError } =
    await input.supabase
      .from("investigations")
      .select("id, transaction_id")
      .eq("id", request.investigationId)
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
  const merchant = privacySafeProviderName(transaction?.merchant_name);
  if (!merchant)
    throw new ResearchError(
      "not_found",
      "No privacy-safe public merchant context is available",
    );

  return {
    ...request,
    query: investigationQuery(merchant, objective),
  };
}

async function prepareSupportResearch(input: {
  request: SupportResearchInput;
  sessionId: string;
  supabase: Supabase;
  userId: string;
  plaid?: Pick<PlaidApi, "institutionsGetById" | "itemGet">;
}) {
  const objective = input.request.objective;
  let caseContext: Awaited<ReturnType<typeof getOwnedInvestigationContext>>;
  try {
    caseContext = await getOwnedInvestigationContext({
      investigationId: input.request.investigationId,
      supabase: input.supabase,
      userId: input.userId,
    });
  } catch (error) {
    if (error instanceof InvestigationError) {
      throw new ResearchError(
        error.kind === "not_found" ? "not_found" : "database",
        "Resolved investigation is unavailable",
      );
    }
    throw error;
  }

  const { data: transaction, error: transactionError } = await input.supabase
    .from("transactions")
    .select("plaid_item_id, merchant_name, metadata")
    .eq("id", caseContext.transactionId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (transactionError)
    throw new ResearchError(
      "database",
      "Investigation transaction lookup failed",
    );

  const purpose = supportPurpose(objective);
  let transactionItemId = transaction?.plaid_item_id ?? null;
  if (purpose === "bank_dispute" && !transactionItemId) {
    const { data: account, error: accountError } = await input.supabase
      .from("plaid_accounts")
      .select("plaid_item_id")
      .eq("id", caseContext.transaction.account.id)
      .eq("user_id", input.userId)
      .maybeSingle();
    if (accountError)
      throw new ResearchError("database", "Linked account lookup failed");
    transactionItemId = account?.plaid_item_id ?? null;
  }
  const provider =
    objective === "merchant_refund_support"
      ? resolveMerchantSupportProvider({
          transaction,
          fallbackName: caseContext.transaction.merchant,
        })
      : await resolveInstitutionSupportProvider({
          plaid: input.plaid,
          supabase: input.supabase,
          transactionItemId,
          userId: input.userId,
        });

  if (!provider.name)
    throw new ResearchError(
      "not_found",
      "The provider linked to this investigation is unavailable",
    );

  return {
    ...input.request,
    topic: "general" as const,
    query: supportQuery(provider.name, purpose),
    ...(provider.officialDomain
      ? { searchDomains: [provider.officialDomain] }
      : {}),
    supportEvidence: {
      investigationId: input.request.investigationId,
      officialDomain: provider.officialDomain,
      purpose,
      userId: input.userId,
    },
  };
}

function resolveMerchantSupportProvider(input: {
  transaction: { merchant_name: string | null; metadata: unknown } | null;
  fallbackName: string | null;
}) {
  const record = input.transaction;
  const metadata =
    record?.metadata &&
    typeof record.metadata === "object" &&
    !Array.isArray(record.metadata)
      ? (record.metadata as Record<string, unknown>)
      : {};
  const website = safeHttpsWebsite(metadata.website);
  return {
    name: privacySafeProviderName(record?.merchant_name ?? input.fallbackName),
    officialDomain: website ? websiteHost(website) : null,
  };
}

async function resolveInstitutionSupportProvider(input: {
  plaid?: Pick<PlaidApi, "institutionsGetById" | "itemGet">;
  supabase: Supabase;
  transactionItemId: string | null | undefined;
  userId: string;
}) {
  if (!input.transactionItemId) return { name: null, officialDomain: null };
  const { data: item, error } = await input.supabase
    .from("plaid_items")
    .select("id")
    .eq("id", input.transactionItemId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (error)
    throw new ResearchError("database", "Linked institution lookup failed");
  if (!item) return { name: null, officialDomain: null };

  const { data: secret, error: secretError } = await input.supabase
    .from("plaid_item_secrets")
    .select("access_token")
    .eq("plaid_item_id", item.id)
    .maybeSingle();
  if (secretError)
    throw new ResearchError("database", "Linked institution lookup failed");
  if (!secret?.access_token) return { name: null, officialDomain: null };

  const plaid = input.plaid ?? createPlaidClient();
  let plaidItem: Awaited<ReturnType<typeof plaid.itemGet>>;
  try {
    plaidItem = await plaid.itemGet({ access_token: secret.access_token });
  } catch {
    return { name: null, officialDomain: null };
  }

  const institutionId = plaidItem.data.item.institution_id;
  const institutionName = privacySafeProviderName(
    plaidItem.data.item.institution_name,
  );
  if (!institutionId) return { name: institutionName, officialDomain: null };

  try {
    const response = await plaid.institutionsGetById({
      institution_id: institutionId,
      country_codes: [CountryCode.Us],
      options: { include_optional_metadata: true },
    });
    const institution = response.data.institution;
    const website = safeHttpsWebsite(institution.url);
    return {
      name: privacySafeProviderName(institution.name) ?? institutionName,
      officialDomain: website ? websiteHost(website) : null,
    };
  } catch {
    return {
      name: institutionName,
      officialDomain: null,
    };
  }
}

function supportPurpose(objective: SupportObjective): SupportPurpose {
  return objective === "institution_dispute_support"
    ? "bank_dispute"
    : "refund_request";
}

function supportQuery(name: string, purpose: SupportPurpose) {
  const objective = {
    bank_dispute:
      "official support for disputing an unauthorized card transaction contact options",
    refund_request: "official customer support refund request contact options",
  }[purpose];
  return `${name} ${objective}`;
}

function isSupportObjective(
  objective: InvestigationResearchObjective,
): objective is SupportObjective {
  return (
    objective === "institution_dispute_support" ||
    objective === "merchant_refund_support"
  );
}

export async function searchPublicResearch(
  input: PreparedResearch,
  dependencies: {
    apiKey?: string;
    evidenceSecret?: string;
    search?: Search;
  } = {},
) {
  const env = parseServerEnv(process.env);
  const apiKey = dependencies.apiKey?.trim() ?? env.TAVILY_API_KEY?.trim();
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
      includeRawContent: input.supportEvidence?.officialDomain ? "text" : false,
      maxResults: input.maxResults,
      searchDepth: "basic",
      timeout: SEARCH_TIMEOUT_MS,
      topic: input.topic,
      ...(input.searchDomains ? { includeDomains: input.searchDomains } : {}),
      ...(input.timeRange ? { timeRange: input.timeRange } : {}),
    });
    const safeOutput = sanitizeResearchResponse(
      input.mode,
      input.query,
      response,
      {
        officialDomain: input.supportEvidence?.officialDomain,
        support: Boolean(input.supportEvidence),
      },
    );
    if (!input.supportEvidence) return safeOutput;
    if (!input.supportEvidence.officialDomain)
      return publicResearchOutputSchema.parse({
        ...safeOutput,
        supportEmailCandidates: [],
      });

    const secret =
      dependencies.evidenceSecret ?? env.SENTINEL_AGENT_AUTH_SECRET;
    if (!secret)
      return publicResearchOutputSchema.parse({
        ...safeOutput,
        supportEmailCandidates: [],
      });

    const candidates = await supportEmailCandidates({
      investigationId: input.supportEvidence.investigationId,
      purpose: input.supportEvidence.purpose,
      response,
      secret,
      userId: input.supportEvidence.userId,
      officialDomain: input.supportEvidence.officialDomain,
    });
    return publicResearchOutputSchema.parse({
      ...safeOutput,
      supportEmailCandidates: candidates,
    });
  } catch (error) {
    if (error instanceof ResearchError) throw error;
    throw new ResearchError("provider", "Public research is unavailable");
  }
}

export function sanitizeResearchResponse(
  mode: PublicResearchInput["mode"],
  query: string,
  response: TavilySearchResponse,
  options: { officialDomain?: string | null; support?: boolean } = {},
) {
  const results = response.results
    .filter((result) =>
      options.officialDomain
        ? isOfficialSupportSource(result.url, options.officialDomain)
        : true,
    )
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
          ...(options.support
            ? {
                sourceStatus: options.officialDomain
                  ? "official"
                  : "unverified",
              }
            : {}),
        },
      );
      return parsed.success ? [parsed.data] : [];
    })
    .slice(0, 5);
  return publicResearchOutputSchema.parse({ mode, query, results });
}

async function supportEmailCandidates(input: {
  investigationId: string;
  purpose: SupportPurpose;
  response: TavilySearchResponse;
  secret: string;
  userId: string;
  officialDomain: string;
}) {
  const candidates = [];
  const seen = new Set<string>();
  for (const source of input.response.results) {
    if (!isOfficialSupportSource(source.url, input.officialDomain)) continue;
    const content = source.rawContent ?? source.content;
    for (const match of content.matchAll(emailPattern)) {
      const email = match[0].toLowerCase();
      if (!emailSchema.safeParse(email).success || seen.has(email)) continue;
      seen.add(email);
      const index = match.index ?? 0;
      const excerpt = cleanText(
        content.slice(Math.max(0, index - 100), index + email.length + 140),
        300,
      );
      const evidenceToken = await signSupportRecipientEvidence({
        claims: {
          email,
          investigationId: input.investigationId,
          purpose: input.purpose,
          sourceUrl: source.url,
        },
        secret: input.secret,
        userId: input.userId,
      });
      candidates.push({
        email,
        evidenceToken,
        excerpt,
        sourceTitle: cleanText(source.title, 200),
        sourceUrl: source.url,
      });
      if (candidates.length >= MAX_SUPPORT_EMAIL_CANDIDATES) return candidates;
    }
  }
  return candidates;
}

const emailSchema =
  publicResearchOutputSchema.shape.supportEmailCandidates.unwrap().element.shape
    .email;
const emailPattern =
  /\b[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+\b/gi;

function isOfficialSupportSource(url: string, officialDomain: string) {
  try {
    const parsed = new URL(url);
    const hostname = normalizedHostname(parsed.hostname);
    return (
      parsed.protocol === "https:" &&
      (hostname === officialDomain || hostname.endsWith(`.${officialDomain}`))
    );
  } catch {
    return false;
  }
}

function safeHttpsWebsite(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function websiteHost(value: string) {
  return normalizedHostname(new URL(value).hostname);
}

function normalizedHostname(hostname: string) {
  return hostname.toLowerCase().replace(/^www\./, "");
}

function investigationQuery(
  providerName: string,
  objective: InvestigationResearchObjective,
) {
  const objectiveQuery: Record<InvestigationResearchObjective, string> = {
    merchant_legitimacy: "official website company legitimacy",
    merchant_presence: "official locations and service area",
    billing_conventions: "official billing descriptor charge naming",
    receipt_behavior: "official receipt and order confirmation practices",
    institution_dispute_support:
      "official support for disputing an unauthorized card transaction contact options",
    merchant_refund_support:
      "official customer support refund request contact options",
  };
  return `${providerName} ${objectiveQuery[objective]}`;
}

function privacySafeProviderName(value: string | null | undefined) {
  if (!value) return null;
  const name = value
    .replace(/[^\p{L}\p{N}&.' -]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  if (name.length < 2 || /^[A-Z0-9]{8,}$/.test(name)) return null;
  return name;
}

function cleanText(value: string, maximumLength: number) {
  const cleaned = value.replace(/\s+/g, " ").trim();
  return cleaned.length <= maximumLength
    ? cleaned
    : `${cleaned.slice(0, maximumLength - 3).trimEnd()}...`;
}
