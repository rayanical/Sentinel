import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { provisionWalletInstallation } from "@/lib/api";
import { setupQueryKeys, walletQueryOptions } from "@/lib/setup-queries";
import { Status } from "./status";
import type { AuthSession } from "./types";
import { formatDateTime, getErrorMessage } from "./utils";

export function WalletTelemetrySettings({
  session,
}: Readonly<{ session: AuthSession }>) {
  const queryClient = useQueryClient();
  const [credentials, setCredentials] = useState<{
    endpoint: string;
    secret: string;
  } | null>(null);
  const wallet = useQuery(
    walletQueryOptions(session.user.id, session.access_token),
  );
  const provision = useMutation({
    mutationFn: () => provisionWalletInstallation(session.access_token),
    onSuccess: (result) => {
      setCredentials({ endpoint: result.endpoint, secret: result.secret });
      queryClient.setQueryData(setupQueryKeys.wallet(session.user.id), {
        installation: {
          enabled: result.enabled,
          id: result.id,
          latestEvent: result.latestEvent,
          shortcutDownloadUrl: result.shortcutDownloadUrl,
        },
        shortcutDownloadUrl: result.shortcutDownloadUrl,
      });
    },
  });
  const installation = wallet.data?.installation;
  const downloadUrl =
    installation?.shortcutDownloadUrl ?? wallet.data?.shortcutDownloadUrl;
  const error = wallet.error ?? provision.error;

  return (
    <div className="space-y-4 border-t border-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-medium">Wallet telemetry</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Optional phone-side context for faster transaction checks.
          </p>
        </div>
        <div className="flex gap-2">
          {installation ? (
            <Button
              disabled={wallet.isFetching}
              onClick={() => void wallet.refetch()}
              type="button"
              variant="ghost"
            >
              Refresh
            </Button>
          ) : null}
          <Button
            disabled={wallet.isPending || provision.isPending}
            onClick={() => provision.mutate()}
            type="button"
            variant={installation ? "secondary" : "default"}
          >
            {installation ? "Rotate credentials" : "Set up telemetry"}
          </Button>
        </div>
      </div>

      {installation ? (
        <div className="space-y-2 rounded-md border border-border p-3 text-sm">
          <p>
            Status: <span className="font-medium">Ready for Shortcut</span>
          </p>
          {installation.latestEvent ? (
            <div className="space-y-1 text-muted-foreground">
              <p>
                Last received{" "}
                {formatDateTime(installation.latestEvent.receivedAt)}:
                {` ${installation.latestEvent.merchant ?? "Unknown merchant"} · ${installation.latestEvent.amount.toFixed(2)} ${installation.latestEvent.currency ?? ""}`}
              </p>
              <p>
                Plaid match: {installation.latestEvent.matchStatus}
                {installation.latestEvent.matchConfidence
                  ? ` (${installation.latestEvent.matchConfidence} confidence)`
                  : ""}
              </p>
              {installation.latestEvent.placeLabel ? (
                <p>{installation.latestEvent.placeLabel}</p>
              ) : null}
            </div>
          ) : (
            <p className="text-muted-foreground">No test event received yet.</p>
          )}
        </div>
      ) : null}

      {credentials ? (
        <div className="space-y-3 rounded-md bg-muted p-3 text-sm">
          <p className="font-medium">Shortcut credentials</p>
          <p className="text-muted-foreground">
            Shown once. Rotating credentials invalidates the previous secret.
          </p>
          <Credential label="POST URL" value={credentials.endpoint} />
          <Credential
            label="Authorization header"
            value={`Bearer ${credentials.secret}`}
          />
        </div>
      ) : null}

      <div className="space-y-2 text-sm">
        <p className="font-medium">Onboarding steps</p>
        <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
          <li>Download and inspect the Sentinel Wallet Shortcut.</li>
          <li>Add a Wallet transaction automation in Shortcuts.</li>
          <li>
            Choose the cards that should trigger it and enable Run Immediately.
          </li>
          <li>Paste the generated POST URL and Authorization header.</li>
          <li>Run one test and return here to confirm receipt.</li>
        </ol>
      </div>

      {downloadUrl ? (
        <Button asChild variant="secondary">
          <a href={downloadUrl} rel="noreferrer" target="_blank">
            Download Shortcut
          </a>
        </Button>
      ) : (
        <Button disabled type="button" variant="secondary">
          Shortcut link not published yet
        </Button>
      )}

      <Status
        state={
          wallet.isPending || provision.isPending
            ? "loading"
            : error
              ? "error"
              : installation
                ? "success"
                : "idle"
        }
        text={
          error
            ? getErrorMessage(error)
            : provision.isPending
              ? "Creating secure installation credentials..."
              : null
        }
      />
      <p className="text-xs text-muted-foreground">
        Location labels © OpenStreetMap contributors.
      </p>
    </div>
  );
}

function Credential({
  label,
  value,
}: Readonly<{ label: string; value: string }>) {
  const [copied, setCopied] = useState(false);

  async function copyValue() {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <label className="block space-y-1">
      <span className="font-medium">{label}</span>
      <span className="flex gap-2">
        <input
          className="h-10 min-w-0 flex-1 rounded-md border border-border bg-background px-3 font-mono text-xs"
          onFocus={(event) => event.currentTarget.select()}
          readOnly
          value={value}
        />
        <Button
          aria-label={`Copy ${label}`}
          onClick={() => void copyValue()}
          size="icon"
          title={`Copy ${label}`}
          type="button"
          variant="secondary"
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </Button>
      </span>
    </label>
  );
}
