import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  connectGoogleIntegration,
  getGoogleIntegrationStatus,
} from "@/lib/api";
import type { AuthSession } from "./types";

type Provider = "gmail" | "calendar";

export function GoogleIntegrations({
  session,
}: Readonly<{ session: AuthSession }>) {
  return (
    <div className="space-y-4">
      <GoogleConnection provider="gmail" session={session} />
      <GoogleConnection provider="calendar" session={session} />
    </div>
  );
}

function GoogleConnection({
  provider,
  session,
}: Readonly<{ provider: Provider; session: AuthSession }>) {
  const [connectUrl, setConnectUrl] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = useQuery({
    queryKey: ["setup", session.user.id, "integration", provider],
    queryFn: () => getGoogleIntegrationStatus(session.access_token, provider),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });

  async function connect() {
    setPending(true);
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
      setConnectUrl(result.connectUrl);
      await status.refetch();
    } catch {
      setError("Couldn’t start the connection. Try again in a moment.");
    } finally {
      setPending(false);
    }
  }

  const connected = status.data?.status === "connected";
  const name = provider === "gmail" ? "Gmail" : "Google Calendar";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-4">
      <div>
        <p className="font-medium">{name}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {status.isPending
            ? "Checking connection…"
            : status.isError
              ? "Connection status unavailable."
              : connected
                ? "Connected"
                : status.data?.status === "not_configured"
                  ? "Connection is not configured yet."
                  : provider === "gmail"
                    ? "Find receipts and order details."
                    : "Add context from your schedule."}
        </p>
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
      </div>
      {status.isError ? (
        <Button
          onClick={() => void status.refetch()}
          type="button"
          variant="ghost"
        >
          Retry
        </Button>
      ) : connectUrl && !connected ? (
        <div className="flex items-center gap-2">
          <a
            className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
            href={connectUrl}
            target="_blank"
            rel="noreferrer"
          >
            Continue with Google
          </a>
          <Button
            disabled={status.isFetching}
            onClick={() => void status.refetch()}
            type="button"
            variant="ghost"
          >
            Check status
          </Button>
        </div>
      ) : !connected && status.data?.status === "connection_required" ? (
        <Button
          disabled={pending}
          onClick={() => void connect()}
          type="button"
          variant="secondary"
        >
          {pending ? "Connecting..." : "Connect"}
        </Button>
      ) : null}
    </div>
  );
}
