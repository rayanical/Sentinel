import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { createTelegramLinkCode } from "@/lib/api";
import { setupQueryKeys, telegramQueryOptions } from "@/lib/setup-queries";
import { Status } from "./status";
import type { AuthSession } from "./types";
import { formatDateTime, getErrorMessage } from "./utils";

export function TelegramSettings({
  session,
}: Readonly<{ session: AuthSession }>) {
  const queryClient = useQueryClient();
  const status = useQuery(
    telegramQueryOptions(session.user.id, session.access_token),
  );
  const linkCode = useMutation({
    mutationFn: () => createTelegramLinkCode(session.access_token),
    onSuccess: () => {
      queryClient.setQueryData(setupQueryKeys.telegram(session.user.id), {
        connected: false,
        firstName: null,
        lastName: null,
        linkedAt: null,
        username: null,
      });
    },
  });
  const connection = status.data;
  const displayName = connection
    ? connection.username
      ? `@${connection.username}`
      : [connection.firstName, connection.lastName].filter(Boolean).join(" ")
    : "";
  const error = linkCode.error ?? status.error;

  return (
    <div className="space-y-3 border-t border-border pt-5">
      <h2 className="text-lg font-medium">Telegram</h2>
      {connection?.connected ? (
        <div className="rounded-md border border-border p-3 text-sm">
          <p className="font-medium">
            Connected{displayName ? ` as ${displayName}` : ""}
          </p>
          {connection.linkedAt ? (
            <p className="mt-1 text-muted-foreground">
              Linked {formatDateTime(connection.linkedAt)}
            </p>
          ) : null}
        </div>
      ) : null}
      <Button
        disabled={linkCode.isPending || status.isPending}
        onClick={() => linkCode.mutate()}
        type="button"
        variant="secondary"
      >
        {connection?.connected
          ? "Relink Telegram"
          : "Create Telegram link code"}
      </Button>
      {connection?.connected ? (
        <p className="text-sm text-muted-foreground">
          Relinking immediately disconnects this chat, then creates a new
          15-minute code.
        </p>
      ) : null}
      {linkCode.data ? (
        <div className="rounded-md bg-muted p-3 text-sm">
          <p className="font-mono text-xl font-semibold tracking-wide">
            {linkCode.data.code}
          </p>
          <p className="mt-1 text-muted-foreground">
            Expires {formatDateTime(linkCode.data.expiresAt)}
          </p>
        </div>
      ) : null}
      <Status
        state={
          linkCode.isPending || status.isPending
            ? "loading"
            : error
              ? "error"
              : linkCode.isSuccess || connection?.connected
                ? "success"
                : "idle"
        }
        text={
          error
            ? getErrorMessage(error)
            : linkCode.isPending
              ? "Creating Telegram link code..."
              : linkCode.isSuccess
                ? "Send this code to the Sentinel Telegram bot."
                : null
        }
      />
    </div>
  );
}
