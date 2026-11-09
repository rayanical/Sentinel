import { useState } from "react";
import { Button } from "@/components/ui/button";
import { connectGoogleIntegration } from "@/lib/api";
import type { AuthSession } from "./types";

type Provider = "gmail" | "calendar";
type Connection = { status: string; connectUrl?: string };

export function GoogleIntegrations({
  session,
}: Readonly<{ session: AuthSession }>) {
  const [pending, setPending] = useState<Provider | null>(null);
  const [connections, setConnections] = useState<
    Partial<Record<Provider, Connection>>
  >({});
  const [error, setError] = useState<string | null>(null);

  async function connect(provider: Provider) {
    setPending(provider);
    setError(null);
    try {
      const result = await connectGoogleIntegration(
        session.access_token,
        provider,
      );
      if (
        result.connectUrl &&
        new URL(result.connectUrl).protocol !== "https:"
      ) {
        throw new Error("Invalid connection URL");
      }
      setConnections((current) => ({ ...current, [provider]: result }));
    } catch {
      setError("Couldn’t start the connection. Try again in a moment.");
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="space-y-4">
      {(["gmail", "calendar"] as const).map((provider) => {
        const result = connections[provider];
        const name = provider === "gmail" ? "Gmail" : "Google Calendar";
        return (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4"
            key={provider}
          >
            <div>
              <p className="font-medium">{name}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {result?.status === "connected"
                  ? "Connected"
                  : result?.status === "not_configured"
                    ? "Connection is not configured yet."
                    : provider === "gmail"
                      ? "Find receipts and order details."
                      : "Add context from your schedule."}
              </p>
            </div>
            {result?.connectUrl ? (
              <div className="flex items-center gap-2">
                <a
                  className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
                  href={result.connectUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Continue with Google
                </a>
                <Button
                  disabled={pending !== null}
                  onClick={() => void connect(provider)}
                  type="button"
                  variant="ghost"
                >
                  Check status
                </Button>
              </div>
            ) : result?.status !== "connected" ? (
              <Button
                disabled={pending !== null}
                onClick={() => void connect(provider)}
                type="button"
                variant="secondary"
              >
                {pending === provider ? "Connecting..." : "Connect"}
              </Button>
            ) : null}
          </div>
        );
      })}
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
