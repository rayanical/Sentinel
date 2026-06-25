import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import {
  type PlaidLinkOnExit,
  type PlaidLinkOnSuccess,
  usePlaidLink,
} from "react-plaid-link";
import { Button } from "@/components/ui/button";
import {
  createPlaidLinkToken,
  createTelegramLinkCode,
  exchangePlaidPublicToken,
  syncPlaidTransactions,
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

  const handleSuccess = useCallback<PlaidLinkOnSuccess>(
    async (publicToken, metadata) => {
      setPendingOpen(false);
      setState("loading");
      setMessage("Saving bank connection...");

      try {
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
      } catch (error) {
        setState("error");
        setMessage(getErrorMessage(error));
      }
    },
    [session.access_token],
  );

  const handleExit = useCallback<PlaidLinkOnExit>((error) => {
    setPendingOpen(false);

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
      setLinkToken(response.linkToken);
      setPendingOpen(true);
      setMessage("Opening Plaid Link...");
    } catch (error) {
      setPendingOpen(false);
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
        `Synced ${result.synced.items} item(s): ${result.synced.added} added, ${result.synced.modified} modified, ${result.synced.removed} removed.`,
      );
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
