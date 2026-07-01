import type { PlaidItemHealth } from "@sentinel/schemas";
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import {
  type PlaidLinkOnExit,
  type PlaidLinkOnSuccess,
  usePlaidLink,
} from "react-plaid-link";
import { Button } from "@/components/ui/button";
import {
  confirmPlaidItemRecovery,
  createPlaidLinkToken,
  createPlaidUpdateLinkToken,
  createTelegramLinkCode,
  exchangePlaidPublicToken,
  getProfileSettings,
  listPlaidItems,
  syncPlaidTransactions,
  updateProfileTimezone,
} from "@/lib/api";
import { hasSupabaseBrowserConfig } from "@/lib/env";
import { getSupabaseBrowserClient } from "@/lib/supabase";

export const Route = createFileRoute("/")({
  component: SetupPage,
});

type AuthMode = "sign-in" | "sign-up";
type RequestState = "idle" | "loading" | "success" | "error";

type AuthSession = {
  access_token: string;
  user: {
    email?: string | null;
    id: string;
  };
};

function SetupPage() {
  const auth = useAuthSession();

  return (
    <main className="mx-auto min-h-svh w-full max-w-2xl px-6 py-10">
      <h1 className="text-2xl font-semibold">Sentinel setup</h1>
      <p className="mt-2 text-muted-foreground">
        Sign in, connect a Plaid Sandbox bank, then run one transaction sync.
      </p>

      {auth.session ? (
        <BankSetup session={auth.session} signOut={auth.signOut} />
      ) : (
        <AuthForm auth={auth} />
      )}
    </main>
  );
}

function AuthForm({
  auth,
}: Readonly<{ auth: ReturnType<typeof useAuthSession> }>) {
  const [email, setEmail] = useState("");
  const [mode, setMode] = useState<AuthMode>("sign-in");
  const [password, setPassword] = useState("");

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await auth.submit({ email, mode, password });
  }

  if (!hasSupabaseBrowserConfig()) {
    return (
      <p className="mt-6 rounded-md border border-border p-4 text-sm">
        Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY.
      </p>
    );
  }

  return (
    <section className="mt-8">
      <h2 className="text-lg font-medium">
        {mode === "sign-in" ? "Sign in" : "Create account"}
      </h2>
      <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
        <label className="block text-sm font-medium">
          Email
          <input
            autoComplete="email"
            className="mt-2 h-10 w-full rounded-md border border-border px-3"
            onChange={(event) => setEmail(event.target.value)}
            required
            type="email"
            value={email}
          />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input
            autoComplete={
              mode === "sign-in" ? "current-password" : "new-password"
            }
            className="mt-2 h-10 w-full rounded-md border border-border px-3"
            minLength={6}
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
        </label>
        <div className="flex flex-wrap gap-3">
          <Button disabled={auth.status === "loading"} type="submit">
            {mode === "sign-in" ? "Sign in" : "Create account"}
          </Button>
          <Button
            onClick={() =>
              setMode((current) =>
                current === "sign-in" ? "sign-up" : "sign-in",
              )
            }
            type="button"
            variant="secondary"
          >
            {mode === "sign-in" ? "Create account" : "Use sign in"}
          </Button>
        </div>
      </form>
      <Status state={auth.status} text={auth.message} />
    </section>
  );
}

function BankSetup({
  session,
  signOut,
}: Readonly<{
  session: AuthSession;
  signOut: () => Promise<void>;
}>) {
  const [items, setItems] = useState<PlaidItemHealth[]>([]);
  const [itemsMessage, setItemsMessage] = useState<string | null>(null);
  const [itemsState, setItemsState] = useState<RequestState>("loading");
  const [linkAction, setLinkAction] = useState<{
    itemId?: string;
    mode: "connect" | "update";
  } | null>(null);
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pendingOpen, setPendingOpen] = useState(false);
  const [state, setState] = useState<RequestState>("idle");
  const [telegramLinkCode, setTelegramLinkCode] = useState<{
    code: string;
    expiresAt: string;
  } | null>(null);
  const [telegramMessage, setTelegramMessage] = useState<string | null>(null);
  const [telegramState, setTelegramState] = useState<RequestState>("idle");

  const refreshItems = useCallback(async () => {
    setItemsState("loading");

    try {
      const result = await listPlaidItems(session.access_token);
      setItems(result.items);
      setItemsMessage(null);
      setItemsState("success");
    } catch (error) {
      setItemsMessage(getErrorMessage(error));
      setItemsState("error");
    }
  }, [session.access_token]);

  useEffect(() => {
    void refreshItems();
  }, [refreshItems]);

  const handleSuccess = useCallback<PlaidLinkOnSuccess>(
    async (publicToken, metadata) => {
      setPendingOpen(false);
      setState("loading");
      setMessage(
        linkAction?.mode === "update"
          ? "Checking the repaired connection..."
          : "Saving bank connection...",
      );

      try {
        if (linkAction?.mode === "update" && linkAction.itemId) {
          const result = await confirmPlaidItemRecovery(
            session.access_token,
            linkAction.itemId,
          );

          setState(result.recovered ? "success" : "error");
          setMessage(
            result.recovered
              ? "Bank connection restored and transactions synced."
              : "Plaid still reports a problem with this connection.",
          );
          setLinkAction(null);
          await refreshItems();
          return;
        }

        const result = await exchangePlaidPublicToken(session.access_token, {
          institution: metadata.institution
            ? {
                id: metadata.institution.institution_id,
                name: metadata.institution.name,
              }
            : undefined,
          publicToken,
        });

        setState("success");
        setMessage(`Connected ${result.accountCount} Plaid account(s).`);
        setLinkAction(null);
        await refreshItems();
      } catch (error) {
        setState("error");
        setMessage(getErrorMessage(error));
      }
    },
    [linkAction, refreshItems, session.access_token],
  );

  const handleExit = useCallback<PlaidLinkOnExit>((error) => {
    setPendingOpen(false);
    setLinkAction(null);

    if (error) {
      setState("error");
      setMessage(error.display_message || error.error_message);
    }
  }, []);

  const { open, ready } = usePlaidLink({
    onExit: handleExit,
    onSuccess: handleSuccess,
    token: linkToken,
  });

  useEffect(() => {
    if (pendingOpen && ready) {
      open();
    }
  }, [open, pendingOpen, ready]);

  async function connectBank() {
    setState("loading");
    setMessage("Requesting Plaid Link token...");

    try {
      const response = await createPlaidLinkToken(session.access_token);
      setLinkAction({ mode: "connect" });
      setLinkToken(response.linkToken);
      setPendingOpen(true);
      setMessage("Opening Plaid Link...");
    } catch (error) {
      setPendingOpen(false);
      setState("error");
      setMessage(getErrorMessage(error));
    }
  }

  async function reconnectItem(itemId: string) {
    setState("loading");
    setMessage("Requesting a secure reconnect session...");

    try {
      const response = await createPlaidUpdateLinkToken(
        session.access_token,
        itemId,
      );
      setLinkAction({ itemId, mode: "update" });
      setLinkToken(response.linkToken);
      setPendingOpen(true);
      setMessage("Opening Plaid Link...");
    } catch (error) {
      setPendingOpen(false);
      setLinkAction(null);
      setState("error");
      setMessage(getErrorMessage(error));
    }
  }

  async function syncNow() {
    setState("loading");
    setMessage("Syncing transactions...");

    try {
      const result = await syncPlaidTransactions(session.access_token);
      setState("success");
      setMessage(
        `Synced ${result.synced.items} item(s): ${result.synced.added} added, ${result.synced.modified} modified, ${result.synced.removed} removed${result.synced.skipped ? `, ${result.synced.skipped} already syncing` : ""}.`,
      );
      await refreshItems();
    } catch (error) {
      setState("error");
      setMessage(getErrorMessage(error));
    }
  }

  async function createTelegramCode() {
    setTelegramState("loading");
    setTelegramMessage("Creating Telegram link code...");

    try {
      const result = await createTelegramLinkCode(session.access_token);
      setTelegramLinkCode({
        code: result.code,
        expiresAt: result.expiresAt,
      });
      setTelegramState("success");
      setTelegramMessage("Send this code to the Sentinel Telegram bot.");
    } catch (error) {
      setTelegramLinkCode(null);
      setTelegramState("error");
      setTelegramMessage(getErrorMessage(error));
    }
  }

  return (
    <section className="mt-8 space-y-5">
      <p className="text-sm text-muted-foreground">
        Signed in as {session.user.email ?? session.user.id}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button
          disabled={state === "loading"}
          onClick={connectBank}
          type="button"
        >
          Connect bank
        </Button>
        <Button
          disabled={state === "loading"}
          onClick={syncNow}
          type="button"
          variant="secondary"
        >
          Sync now
        </Button>
        <Button onClick={signOut} type="button" variant="ghost">
          Sign out
        </Button>
      </div>
      <Status state={state} text={message} />
      <TimezoneSettings session={session} />
      <div className="space-y-3 border-t border-border pt-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-medium">Bank connections</h2>
          <Button
            disabled={itemsState === "loading"}
            onClick={() => void refreshItems()}
            size="sm"
            type="button"
            variant="ghost"
          >
            Refresh
          </Button>
        </div>
        {itemsState === "loading" && items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Loading connections...
          </p>
        ) : null}
        {itemsState !== "loading" && items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No bank connections yet.
          </p>
        ) : null}
        {items.map((item) => (
          <div
            className="flex flex-wrap items-start justify-between gap-4 rounded-md border border-border p-4"
            key={item.id}
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {item.institutionName ?? "Plaid connection"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {item.itemErrorMessage
                  ? item.itemErrorMessage
                  : item.transactionsLastSyncedAt
                    ? `Last synced ${formatDateTime(item.transactionsLastSyncedAt)}`
                    : "Connected. Waiting for the first transaction update."}
              </p>
            </div>
            {item.needsUpdate ? (
              <Button
                disabled={state === "loading"}
                onClick={() =>
                  void (item.status === "revoked"
                    ? connectBank()
                    : reconnectItem(item.id))
                }
                size="sm"
                type="button"
              >
                {item.status === "revoked" ? "Connect again" : "Reconnect"}
              </Button>
            ) : (
              <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium text-muted-foreground">
                {item.status === "error"
                  ? "Temporarily unavailable"
                  : "Connected"}
              </span>
            )}
          </div>
        ))}
        <Status state={itemsState} text={itemsMessage} />
      </div>
      <div className="space-y-3 border-t border-border pt-5">
        <h2 className="text-lg font-medium">Telegram</h2>
        <Button
          disabled={telegramState === "loading"}
          onClick={createTelegramCode}
          type="button"
          variant="secondary"
        >
          Create Telegram link code
        </Button>
        {telegramLinkCode ? (
          <div className="rounded-md bg-muted p-3 text-sm">
            <p className="font-mono text-xl font-semibold tracking-wide">
              {telegramLinkCode.code}
            </p>
            <p className="mt-1 text-muted-foreground">
              Expires {formatDateTime(telegramLinkCode.expiresAt)}
            </p>
          </div>
        ) : null}
        <Status state={telegramState} text={telegramMessage} />
      </div>
    </section>
  );
}

function TimezoneSettings({ session }: Readonly<{ session: AuthSession }>) {
  const [deviceTimezone] = useState(detectDeviceTimezone);
  const [message, setMessage] = useState<string | null>(null);
  const [state, setState] = useState<RequestState>("loading");
  const [timezone, setTimezone] = useState("");

  useEffect(() => {
    let cancelled = false;

    void getProfileSettings(session.access_token)
      .then(async (profile) => {
        const initial = profile.timezone ?? deviceTimezone;
        if (!initial) {
          if (!cancelled) {
            setMessage("Enter an IANA timezone such as America/Los_Angeles.");
            setState("idle");
          }
          return;
        }
        const saved = profile.timezone
          ? profile
          : await updateProfileTimezone(session.access_token, initial);
        if (!cancelled) {
          setTimezone(saved.timezone ?? initial);
          setMessage(
            profile.timezone
              ? "Timezone controls local dates in Telegram."
              : `Detected and saved ${initial}.`,
          );
          setState("success");
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setMessage(getErrorMessage(error));
          setState("error");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [deviceTimezone, session.access_token]);

  async function save(nextTimezone = timezone) {
    if (!nextTimezone) return;
    setState("loading");
    setMessage("Saving timezone...");
    try {
      const profile = await updateProfileTimezone(
        session.access_token,
        nextTimezone,
      );
      setTimezone(profile.timezone ?? nextTimezone);
      setMessage(`Using ${profile.timezone ?? nextTimezone}.`);
      setState("success");
    } catch (error) {
      setMessage(getErrorMessage(error));
      setState("error");
    }
  }

  return (
    <div className="space-y-3 border-t border-border pt-5">
      <h2 className="text-lg font-medium">Profile</h2>
      <label className="block text-sm font-medium" htmlFor="timezone">
        Timezone
      </label>
      <input
        className="h-10 w-full rounded-md border border-border px-3"
        id="timezone"
        onChange={(event) => setTimezone(event.target.value)}
        placeholder="America/Los_Angeles"
        spellCheck={false}
        value={timezone}
      />
      {deviceTimezone ? (
        <p className="text-sm text-muted-foreground">
          Device timezone: {deviceTimezone}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button
          disabled={state === "loading" || !timezone}
          onClick={() => void save()}
          type="button"
          variant="secondary"
        >
          Save timezone
        </Button>
        {deviceTimezone && deviceTimezone !== timezone ? (
          <Button
            disabled={state === "loading"}
            onClick={() => {
              setTimezone(deviceTimezone);
              void save(deviceTimezone);
            }}
            type="button"
            variant="ghost"
          >
            Use device timezone
          </Button>
        ) : null}
      </div>
      <Status state={state} text={message} />
    </div>
  );
}

function detectDeviceTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
}

function Status({
  state,
  text,
}: Readonly<{ state: RequestState; text: string | null }>) {
  if (!text) {
    return null;
  }

  return (
    <p
      className={
        state === "error"
          ? "mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700"
          : "mt-4 rounded-md bg-muted p-3 text-sm text-muted-foreground"
      }
    >
      {text}
    </p>
  );
}

function useAuthSession() {
  const [message, setMessage] = useState<string | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [status, setStatus] = useState<RequestState>("idle");

  useEffect(() => {
    if (!hasSupabaseBrowserConfig()) {
      return;
    }

    const supabase = getSupabaseBrowserClient();

    void supabase.auth.getSession().then((result: AuthSessionResult) => {
      setSession(result.data.session);
    });

    const { data } = supabase.auth.onAuthStateChange(
      (_event: string, nextSession: AuthSession | null) => {
        setSession(nextSession);
      },
    );

    return () => {
      data.subscription.unsubscribe();
    };
  }, []);

  async function submit(input: {
    email: string;
    mode: AuthMode;
    password: string;
  }) {
    setStatus("loading");
    setMessage(null);

    try {
      const supabase = getSupabaseBrowserClient();
      const result =
        input.mode === "sign-in"
          ? await supabase.auth.signInWithPassword({
              email: input.email,
              password: input.password,
            })
          : await supabase.auth.signUp({
              email: input.email,
              password: input.password,
            });

      if (result.error) {
        throw result.error;
      }

      setSession(result.data.session);
      setStatus("success");
      setMessage(
        result.data.session
          ? "Signed in."
          : "Account created. Check email if confirmations are enabled.",
      );
    } catch (error) {
      setStatus("error");
      setMessage(getErrorMessage(error));
    }
  }

  async function signOut() {
    setStatus("loading");

    try {
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.signOut();

      if (error) {
        throw error;
      }

      setSession(null);
      setStatus("idle");
      setMessage(null);
    } catch (error) {
      setStatus("error");
      setMessage(getErrorMessage(error));
    }
  }

  return {
    message,
    session,
    signOut,
    status,
    submit,
  };
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }

  return "Something went wrong. Please try again.";
}

function formatDateTime(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

type AuthSessionResult = {
  data: {
    session: AuthSession | null;
  };
};
