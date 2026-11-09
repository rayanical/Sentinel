import { parseServerEnv } from "@sentinel/config";
import {
  connectGmailOutputSchema,
  createGmailDraftOutputSchema,
  type GmailMessage,
  type ResolvedGmailDraftInput,
  resolvedGmailDraftInputSchema,
  type SearchGmailInput,
  searchGmailInputSchema,
  searchGmailOutputSchema,
} from "@sentinel/schemas";
import { convert } from "html-to-text";
import { z } from "zod";

const TOOLKIT = "gmail";
type RuntimeEnv = Record<string, string | undefined>;

export type GmailFailure =
  | "not_connected"
  | "already_connected"
  | "tool_missing"
  | "rate_limited"
  | "temporary_failure"
  | "authorization_required";

export interface GmailProviderClient {
  findActiveConnection(input: {
    authConfigId: string;
    userId: string;
  }): Promise<boolean>;
  connect(input: {
    authConfigId: string;
    callbackUrl?: string;
    userId: string;
  }): Promise<{ redirectUrl?: string | null }>;
  execute(input: {
    actionSlug: string;
    arguments: Record<string, unknown>;
    userId: string;
  }): Promise<unknown>;
}

const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function number(value: unknown) {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed)
    ? Math.max(0, Math.trunc(parsed))
    : undefined;
}

function contact(value: unknown) {
  const direct = text(value);
  if (direct) return direct;
  const source = record(value);
  const email = text(source?.email ?? source?.address);
  const name = text(source?.name);
  return email ? (name ? `${name} <${email}>` : email) : name;
}

function strings(value: unknown): string[] {
  if (Array.isArray(value))
    return value.flatMap((item) =>
      contact(item) ? [contact(item) as string] : [],
    );
  const item = contact(value);
  return item ? [item] : [];
}

export function decodeBase64Url(value: string) {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    return Buffer.from(normalized, "base64").toString("utf8");
  } catch {
    return "";
  }
}

export function htmlToReadableText(html: string) {
  return convert(html, {
    baseElements: { selectors: ["body"] },
    selectors: [
      { selector: "img", format: "skip" },
      { selector: "script", format: "skip" },
      { selector: "style", format: "skip" },
      { selector: "head", format: "skip" },
    ],
    wordwrap: false,
  })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

interface BodyCandidate {
  html?: string;
  plain?: string;
}

function bodyData(part: Record<string, unknown>) {
  const body = record(part.body);
  const encoded = text(body?.data ?? part.data);
  const decoded = text(part.text ?? part.content ?? part.bodyText);
  return decoded ?? (encoded ? decodeBase64Url(encoded) : undefined);
}

function collectBodies(value: unknown): BodyCandidate {
  const part = record(value);
  if (!part) return {};
  const result: BodyCandidate = {};
  const mime = text(
    part.mimeType ?? part.mime_type ?? part.contentType,
  )?.toLowerCase();
  const data = bodyData(part);
  if (data && mime?.startsWith("text/plain")) result.plain = data;
  else if (data && mime?.startsWith("text/html")) result.html = data;
  for (const child of Array.isArray(part.parts) ? part.parts : []) {
    const nested = collectBodies(child);
    result.plain ??= nested.plain;
    result.html ??= nested.html;
  }
  return result;
}

function headers(value: unknown) {
  const result = new Map<string, string>();
  for (const item of Array.isArray(value) ? value : []) {
    const header = record(item);
    const name = text(header?.name)?.toLowerCase();
    const value = text(header?.value);
    if (name && value && !result.has(name)) result.set(name, value);
  }
  return result;
}

function attachments(value: unknown): GmailMessage["attachments"] {
  const part = record(value);
  if (!part) return [];
  const filename = text(part.filename ?? part.fileName);
  const body = record(part.body);
  const current: GmailMessage["attachments"] = filename
    ? [
        {
          filename,
          ...(text(part.mimeType ?? part.mime_type)
            ? { mimeType: text(part.mimeType ?? part.mime_type) }
            : {}),
          ...(number(body?.size ?? part.size) !== undefined
            ? { size: number(body?.size ?? part.size) }
            : {}),
        },
      ]
    : [];
  return current.concat(
    (Array.isArray(part.parts) ? part.parts : []).flatMap(attachments),
  );
}

function messageBody(source: Record<string, unknown>, payload: unknown) {
  const direct = text(
    source.bodyText ??
      source.body_text ??
      source.messageText ??
      source.message_text ??
      source.textPlain ??
      source.text ??
      source.body,
  );
  if (direct)
    return looksLikeHtml(direct) ? htmlToReadableText(direct) : direct;
  const directHtml = text(source.bodyHtml ?? source.body_html ?? source.html);
  if (directHtml) return htmlToReadableText(directHtml);
  const candidates = collectBodies(payload);
  return (
    candidates.plain?.trim() ??
    (candidates.html ? htmlToReadableText(candidates.html) : "")
  );
}

function looksLikeHtml(value: string) {
  return /<\/?(?:html|body|div|p|table|tr|td|a|span|br|img|script|style)\b/i.test(
    value,
  );
}

function messageDate(value: unknown) {
  const raw = text(value);
  if (!raw) return undefined;
  const numeric = /^\d+$/.test(raw) ? Number(raw) : undefined;
  const timestamp = numeric === undefined ? Date.parse(raw) : numeric;
  if (!Number.isFinite(timestamp)) return raw;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? raw : date.toISOString();
}

export function projectGmailMessage(value: unknown): GmailMessage | null {
  const source = record(value);
  if (!source) return null;
  const payload = record(source.payload) ?? source;
  const messageHeaders = headers(payload.headers ?? source.headers);
  const messageId = text(source.id ?? source.messageId ?? source.message_id);
  if (!messageId) return null;
  const directTo = source.to ?? source.recipients;
  return {
    messageId,
    threadId: text(source.threadId ?? source.thread_id),
    subject: text(source.subject) ?? messageHeaders.get("subject"),
    from: contact(source.from ?? source.sender) ?? messageHeaders.get("from"),
    to: strings(directTo).length
      ? strings(directTo)
      : strings(messageHeaders.get("to")),
    cc: strings(source.cc).length
      ? strings(source.cc)
      : strings(messageHeaders.get("cc")),
    date: messageDate(
      source.date ??
        source.internalDate ??
        source.internal_date ??
        messageHeaders.get("date"),
    ),
    headerDate: messageDate(messageHeaders.get("date")),
    labels: strings(source.labelIds ?? source.label_ids ?? source.labels),
    body: messageBody(source, payload),
    attachments: [
      ...attachments(payload),
      ...(Array.isArray(source.attachments)
        ? source.attachments.flatMap((item) => {
            const attachment = record(item);
            const filename = text(attachment?.filename ?? attachment?.fileName);
            if (!filename) return [];
            const mimeType = text(
              attachment?.mimeType ?? attachment?.mime_type,
            );
            const size = number(attachment?.size);
            return [
              {
                filename,
                ...(mimeType ? { mimeType } : {}),
                ...(size !== undefined ? { size } : {}),
              },
            ];
          })
        : []),
    ],
  };
}

function messageArray(response: unknown): unknown[] {
  if (Array.isArray(response)) return response;
  const outer = record(response);
  const inner = record(outer?.data ?? outer?.result ?? outer?.response);
  for (const source of [inner, outer])
    for (const key of ["messages", "items", "results"])
      if (Array.isArray(source?.[key])) return source[key] as unknown[];
  return [];
}

export function projectGmailResponse(response: unknown, maxResults: number) {
  return searchGmailOutputSchema.parse({
    provider: "gmail",
    status: "ok",
    messages: messageArray(response)
      .flatMap((item) => {
        const message = projectGmailMessage(item);
        return message ? [message] : [];
      })
      .slice(0, maxResults),
  });
}

function scalar(value: unknown) {
  return typeof value === "string" || typeof value === "number"
    ? String(value).toUpperCase()
    : undefined;
}

function structuredErrorTokens(error: unknown) {
  const tokens: string[] = [];
  const seen = new Set<object>();
  const queue: Array<{ depth: number; value: unknown }> = [
    { depth: 0, value: error },
  ];
  while (queue.length && seen.size < 64) {
    const current = queue.shift();
    if (!current || current.depth > 6) continue;
    const source = record(current.value);
    if (!source || seen.has(source)) continue;
    seen.add(source);
    for (const key of [
      "code",
      "name",
      "slug",
      "status",
      "errorCode",
      "error_code",
    ]) {
      const value = scalar(source[key]);
      if (value) tokens.push(value);
    }
    for (const child of Object.values(source)) {
      if (record(child)) queue.push({ depth: current.depth + 1, value: child });
      else if (Array.isArray(child))
        for (const item of child)
          if (record(item))
            queue.push({ depth: current.depth + 1, value: item });
    }
  }
  return tokens;
}

export function classifyGmailError(error: unknown): GmailFailure {
  const values = structuredErrorTokens(error);
  const has = (pattern: RegExp) => values.some((value) => pattern.test(value));
  if (
    has(
      /AUTH[_-]?REQUIRED|CONNECTED[_-]?ACCOUNT[_-]?NOT[_-]?FOUND|CONNECTEDACCOUNTNOTFOUND/,
    )
  )
    return "not_connected";
  if (has(/MULTIPLE[_-]?CONNECTED[_-]?ACCOUNTS|MULTIPLECONNECTEDACCOUNTS/))
    return "already_connected";
  if (has(/TOOL[_-]?NOT[_-]?FOUND|TOOLNOTFOUND/)) return "tool_missing";
  if (has(/^429$|RATE[_-]?LIMIT(?:ED)?|TOO[_-]?MANY[_-]?REQUESTS/))
    return "rate_limited";
  if (
    has(
      /^403$|PERMISSION_DENIED|INSUFFICIENT[_-]?PERMISSIONS|INSUFFICIENT[_-]?SCOPE/,
    )
  )
    return "authorization_required";
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  if (
    /insufficient.*(?:permission|scope)|permission denied|not authorized.*scope/.test(
      message,
    )
  )
    return "authorization_required";
  if (/connected account (?:was )?not found|auth[_ ]required/.test(message))
    return "not_connected";
  if (/multiple connected accounts/.test(message)) return "already_connected";
  if (/tool .*not found/.test(message)) return "tool_missing";
  if (/rate limit|too many requests/.test(message)) return "rate_limited";
  return "temporary_failure";
}

export function createComposioGmailClient(apiKey: string): GmailProviderClient {
  const instance = import("@composio/core").then(
    ({ Composio }) => new Composio({ apiKey, allowTracking: false }),
  );
  return {
    async findActiveConnection(input) {
      const client = await instance;
      const result = await client.connectedAccounts.list({
        userIds: [input.userId],
        toolkitSlugs: [TOOLKIT],
        authConfigIds: [input.authConfigId],
      });
      const items = Array.isArray(result)
        ? result
        : ((record(result)?.items as unknown[] | undefined) ?? []);
      return items.some((item) =>
        isActiveGmailAccount(item, input.authConfigId),
      );
    },
    async connect(input) {
      const client = await instance;
      const request = await client.connectedAccounts.link(
        input.userId,
        input.authConfigId,
        {
          allowMultiple: false,
          ...(input.callbackUrl ? { callbackUrl: input.callbackUrl } : {}),
        },
      );
      return { redirectUrl: request.redirectUrl };
    },
    async execute(input) {
      const client = await instance;
      return client.tools.execute(input.actionSlug, {
        arguments: input.arguments,
        dangerouslySkipVersionCheck: true,
        userId: input.userId,
      });
    },
  };
}

export function isActiveGmailAccount(value: unknown, authConfigId: string) {
  const account = record(value);
  const authConfig = record(account?.authConfig);
  const toolkit = record(account?.toolkit);
  return (
    scalar(account?.status) === "ACTIVE" &&
    authConfig?.id === authConfigId &&
    scalar(toolkit?.slug) === TOOLKIT.toUpperCase()
  );
}

export async function connectGmail(
  userId: string,
  dependencies?: { client?: GmailProviderClient; env?: RuntimeEnv },
) {
  const env = parseServerEnv(dependencies?.env ?? process.env);
  if (!env.COMPOSIO_API_KEY || !env.COMPOSIO_GMAIL_AUTH_CONFIG_ID)
    return connectGmailOutputSchema.parse({
      provider: "gmail",
      status: "not_configured",
    });
  const client =
    dependencies?.client ?? createComposioGmailClient(env.COMPOSIO_API_KEY);
  const providerUserId = `sentinel:${userId}`;
  try {
    if (
      await client.findActiveConnection({
        authConfigId: env.COMPOSIO_GMAIL_AUTH_CONFIG_ID,
        userId: providerUserId,
      })
    )
      return connectGmailOutputSchema.parse({
        provider: "gmail",
        status: "connected",
      });
    const result = await client.connect({
      authConfigId: env.COMPOSIO_GMAIL_AUTH_CONFIG_ID,
      callbackUrl: env.COMPOSIO_GMAIL_CALLBACK_URL,
      userId: providerUserId,
    });
    return connectGmailOutputSchema.parse({
      provider: "gmail",
      status: result.redirectUrl ? "connection_required" : "connected",
      connectUrl: result.redirectUrl ?? undefined,
    });
  } catch (error) {
    if (classifyGmailError(error) === "already_connected")
      return connectGmailOutputSchema.parse({
        provider: "gmail",
        status: "connected",
      });
    throw error;
  }
}

export async function searchGmail(
  userId: string,
  input: SearchGmailInput,
  dependencies?: { client?: GmailProviderClient; env?: RuntimeEnv },
) {
  const parsed = searchGmailInputSchema.parse(input);
  const env = parseServerEnv(dependencies?.env ?? process.env);
  if (!env.COMPOSIO_API_KEY) throw new Error("Gmail service is not configured");
  const client =
    dependencies?.client ?? createComposioGmailClient(env.COMPOSIO_API_KEY);
  try {
    const response = await client.execute({
      actionSlug: env.COMPOSIO_GMAIL_FETCH_EMAILS_ACTION,
      arguments: {
        include_payload: true,
        include_spam_trash: parsed.includeSpamTrash,
        max_results: parsed.maxResults,
        query: parsed.query,
        user_id: "me",
      },
      userId: `sentinel:${userId}`,
    });
    return projectGmailResponse(response, parsed.maxResults);
  } catch (error) {
    if (classifyGmailError(error) === "not_connected")
      return searchGmailOutputSchema.parse({
        provider: "gmail",
        status: "not_connected",
        messages: [],
      });
    throw error;
  }
}

export class GmailDraftRecipientError extends Error {}

export async function getGmailDraftMessageId(
  userId: string,
  draftId: string,
  client?: GmailProviderClient,
  expected?: ResolvedGmailDraftInput,
) {
  const env = parseServerEnv(process.env);
  const provider =
    client ??
    (env.COMPOSIO_API_KEY && createComposioGmailClient(env.COMPOSIO_API_KEY));
  if (!provider) throw new Error("Gmail is not configured");
  const response = await provider.execute({
    actionSlug: "GMAIL_GET_DRAFT",
    userId: `sentinel:${userId}`,
    arguments: { draft_id: draftId, user_id: "me", format: "full" },
  });
  const data = actionData(response);
  const message = record(data?.message);
  const id = text(message?.messageId ?? message?.id);
  if (!id) throw new Error("Gmail did not return a draft message ID");
  if (expected) {
    const headers = Array.isArray(record(message?.payload)?.headers)
      ? (record(message?.payload)?.headers as unknown[])
      : [];
    const extraRecipients = headers.some((header) => {
      const value = record(header);
      return (
        ["cc", "bcc"].includes(String(value?.name ?? "").toLowerCase()) &&
        Boolean(text(value?.value))
      );
    });
    if (
      extraRecipients ||
      text(message?.to)?.toLowerCase() !==
        expected.recipient.email.toLowerCase() ||
      text(message?.subject) !== expected.subject ||
      text(message?.messageText) !== expected.body ||
      (Array.isArray(message?.attachmentList) &&
        message.attachmentList.length > 0)
    )
      throw new Error("Saved Gmail draft does not match the requested message");
  }
  return id;
}

export async function sendGmailDraft(
  userId: string,
  draftId: string,
  client?: GmailProviderClient,
) {
  const env = parseServerEnv(process.env);
  const provider =
    client ??
    (env.COMPOSIO_API_KEY && createComposioGmailClient(env.COMPOSIO_API_KEY));
  if (!provider) throw new Error("Gmail is not configured");
  actionData(
    await provider.execute({
      actionSlug: "GMAIL_SEND_DRAFT",
      userId: `sentinel:${userId}`,
      arguments: { draft_id: draftId, user_id: "me" },
    }),
  );
}

function actionData(response: unknown) {
  const outer = record(response);
  if (outer?.successful === false) {
    const failure = new Error(text(outer.error) ?? "Gmail action failed");
    Object.assign(failure, { cause: outer });
    throw failure;
  }
  return record(outer?.data ?? outer?.result ?? outer?.response) ?? outer;
}

function headerEmails(header: string | undefined) {
  if (!header) return [];
  return Array.from(
    header.matchAll(/<([^<>]+)>|([^\s<>,;]+@[^\s<>,;]+)/g),
  ).flatMap((match) => {
    const value = (match[1] ?? match[2] ?? "").trim().toLowerCase();
    return z.email().safeParse(value).success ? [value] : [];
  });
}

export async function createGmailDraft(
  userId: string,
  input: ResolvedGmailDraftInput,
  dependencies?: { client?: GmailProviderClient; env?: RuntimeEnv },
) {
  const parsed = resolvedGmailDraftInputSchema.parse(input);
  const env = parseServerEnv(dependencies?.env ?? process.env);
  if (!env.COMPOSIO_API_KEY)
    return createGmailDraftOutputSchema.parse({
      provider: "gmail",
      status: "not_configured",
    });
  const client =
    dependencies?.client ?? createComposioGmailClient(env.COMPOSIO_API_KEY);
  const providerUserId = `sentinel:${userId}`;
  try {
    if (parsed.recipient.kind === "gmail_evidence") {
      const response = await client.execute({
        actionSlug: env.COMPOSIO_GMAIL_FETCH_MESSAGE_ACTION,
        userId: providerUserId,
        arguments: { message_id: parsed.recipient.messageId, user_id: "me" },
      });
      const data = actionData(response);
      const message = projectGmailMessage(record(data?.message) ?? data);
      const addresses = message
        ? [message.from, ...message.to, ...message.cc].flatMap(headerEmails)
        : [];
      if (
        message?.messageId !== parsed.recipient.messageId ||
        !addresses.includes(parsed.recipient.email.toLowerCase())
      )
        throw new GmailDraftRecipientError(
          "Recipient was not present in the selected Gmail evidence. Ask the user for a verified address.",
        );
    }
    const response = await client.execute({
      actionSlug: env.COMPOSIO_GMAIL_CREATE_DRAFT_ACTION,
      userId: providerUserId,
      arguments: {
        recipient_email: parsed.recipient.email,
        subject: parsed.subject,
        body: parsed.body,
        is_html: false,
        user_id: "me",
      },
    });
    const data = actionData(response);
    const draft = record(data?.draft);
    const draftId = text(
      data?.draft_id ?? data?.draftId ?? data?.id ?? draft?.id,
    );
    return createGmailDraftOutputSchema.parse(
      draftId
        ? { provider: "gmail", status: "created", draftId }
        : { provider: "gmail", status: "unknown" },
    );
  } catch (error) {
    const failure = classifyGmailError(error);
    if (failure === "not_connected" || failure === "authorization_required")
      return createGmailDraftOutputSchema.parse({
        provider: "gmail",
        status: failure,
      });
    throw error;
  }
}
