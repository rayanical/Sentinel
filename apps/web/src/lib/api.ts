import { webEnv } from "@/lib/env";

export type LinkTokenResponse = {
  expiration: string;
  linkToken: string;
  requestId: string;
};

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

export type SyncPlaidResponse = {
  ok: true;
  synced: {
    added: number;
    items: number;
    modified: number;
    removed: number;
  };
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

export function createPlaidLinkToken(token: string) {
  return postJson<LinkTokenResponse>("/v1/plaid/link-token", { token });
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
  return postJson<SyncPlaidResponse>("/v1/plaid/sync", { token });
}

export function createTelegramLinkCode(token: string) {
  return postJson<TelegramLinkCodeResponse>("/v1/telegram/link-code", {
    token,
  });
}

async function postJson<TResponse>(path: string, options: ApiOptions) {
  const response = await fetch(`${webEnv.apiUrl}${path}`, {
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    headers: {
      Authorization: `Bearer ${options.token}`,
      "Content-Type": "application/json",
    },
    method: "POST",
  });

  const payload = await readJson(response);

  if (!response.ok) {
    throw new Error(getApiErrorMessage(payload, response.status));
  }

  return payload as TResponse;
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
    "error" in payload &&
    typeof payload.error === "string"
  ) {
    return payload.error;
  }

  if (
    payload &&
    typeof payload === "object" &&
    "message" in payload &&
    typeof payload.message === "string"
  ) {
    return payload.message;
  }

  return `Request failed with status ${status}.`;
}
