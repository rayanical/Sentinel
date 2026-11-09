import {
  connectGmailOutputSchema,
  connectGoogleCalendarOutputSchema,
  plaidItemsResponseSchema,
  plaidLinkTokenResponseSchema,
  plaidSyncResponseSchema,
  profileSettingsSchema,
  telegramLinkStatusSchema,
  walletInstallationProvisionSchema,
  walletInstallationStatusSchema,
} from "@sentinel/schemas";
import { webEnv } from "./env";

export type ExchangePublicTokenInput = {
  institution?: {
    id?: string;
    name?: string;
  };
  publicToken: string;
};

export type ExchangePublicTokenResponse = {
  accountCount: number;
  itemId: string;
  ok: true;
  plaidItemId: string;
  requestId: string;
};

export type TelegramLinkCodeResponse = {
  code: string;
  expiresAt: string;
  ok: true;
};

type ApiOptions = {
  body?: unknown;
  token: string;
};

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function createPlaidLinkToken(token: string) {
  return postJson("/v1/plaid/link-token", { token }).then((payload) =>
    plaidLinkTokenResponseSchema.parse(payload),
  );
}

export function connectGoogleIntegration(
  token: string,
  provider: "gmail" | "calendar",
) {
  return postJson(`/v1/integrations/${provider}/connect`, { token }).then(
    (payload) =>
      provider === "gmail"
        ? connectGmailOutputSchema.parse(payload)
        : connectGoogleCalendarOutputSchema.parse(payload),
  );
}

export function getGoogleIntegrationStatus(
  token: string,
  provider: "gmail" | "calendar",
) {
  return getJson(`/v1/integrations/${provider}/status`, token).then(
    (payload) =>
      provider === "gmail"
        ? connectGmailOutputSchema.parse(payload)
        : connectGoogleCalendarOutputSchema.parse(payload),
  );
}

export function createPlaidUpdateLinkToken(token: string, itemId: string) {
  return postJson("/v1/plaid/link-token/update", {
    body: { itemId },
    token,
  }).then((payload) => plaidLinkTokenResponseSchema.parse(payload));
}

export function exchangePlaidPublicToken(
  token: string,
  body: ExchangePublicTokenInput,
) {
  return postJson<ExchangePublicTokenResponse>(
    "/v1/plaid/exchange-public-token",
    {
      body,
      token,
    },
  );
}

export function syncPlaidTransactions(token: string) {
  return postJson("/v1/plaid/sync", { token }).then((payload) =>
    plaidSyncResponseSchema.parse(payload),
  );
}

export function listPlaidItems(token: string) {
  return getJson("/v1/plaid/items", token).then((payload) =>
    plaidItemsResponseSchema.parse(payload),
  );
}

export function disconnectPlaidItem(token: string, itemId: string) {
  return requestJson(`/v1/plaid/items/${encodeURIComponent(itemId)}`, {
    method: "DELETE",
    token,
  });
}

export function confirmPlaidItemRecovery(token: string, itemId: string) {
  return postJson<{ ok: true; recovered: boolean }>("/v1/plaid/items/recover", {
    body: { itemId },
    token,
  });
}

export function createTelegramLinkCode(token: string) {
  return postJson<TelegramLinkCodeResponse>("/v1/telegram/link-code", {
    token,
  });
}

export function getTelegramLinkStatus(token: string) {
  return getJson("/v1/telegram/status", token).then((payload) =>
    telegramLinkStatusSchema.parse(payload),
  );
}

export function getProfileSettings(token: string) {
  return getJson("/v1/profile", token).then((payload) =>
    profileSettingsSchema.parse(payload),
  );
}

export function updateProfileTimezone(token: string, timezone: string) {
  return requestJson("/v1/profile", {
    body: { timezone },
    method: "PATCH",
    token,
  }).then((payload) => profileSettingsSchema.parse(payload));
}

export async function getWalletInstallation(token: string) {
  const payload = (await getJson("/v1/wallet", token)) as {
    installation: unknown;
    shortcutDownloadUrl?: string | null;
  };
  return {
    installation: payload.installation
      ? walletInstallationStatusSchema.parse(payload.installation)
      : null,
    shortcutDownloadUrl: payload.shortcutDownloadUrl ?? null,
  };
}

export function provisionWalletInstallation(token: string) {
  return postJson("/v1/wallet", { token }).then((payload) =>
    walletInstallationProvisionSchema.parse(payload),
  );
}

async function postJson<TResponse = unknown>(
  path: string,
  options: ApiOptions,
) {
  return requestJson<TResponse>(path, { ...options, method: "POST" });
}

async function requestJson<TResponse = unknown>(
  path: string,
  options: ApiOptions & { method: "DELETE" | "PATCH" | "POST" },
) {
  const response = await fetch(`${webEnv.apiUrl}${path}`, {
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    headers: {
      Authorization: `Bearer ${options.token}`,
      "Content-Type": "application/json",
    },
    method: options.method,
  });

  const payload = await readJson(response);

  if (!response.ok) {
    throw new ApiError(
      getApiErrorMessage(payload, response.status),
      response.status,
    );
  }

  return payload as TResponse;
}

async function getJson(path: string, token: string) {
  const response = await fetch(`${webEnv.apiUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = await readJson(response);

  if (!response.ok) {
    throw new ApiError(
      getApiErrorMessage(payload, response.status),
      response.status,
    );
  }

  return payload;
}

async function readJson(response: Response) {
  const text = await response.text();

  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function getApiErrorMessage(payload: unknown, status: number) {
  if (
    payload &&
    typeof payload === "object" &&
    "message" in payload &&
    typeof payload.message === "string"
  ) {
    return payload.message;
  }

  if (
    payload &&
    typeof payload === "object" &&
    "error" in payload &&
    typeof payload.error === "string"
  ) {
    return payload.error;
  }

  return `Request failed with status ${status}.`;
}
