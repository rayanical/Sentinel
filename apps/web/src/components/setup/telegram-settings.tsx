import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { createTelegramLinkCode } from "@/lib/api";
import { Status } from "./status";
import type { AuthSession } from "./types";
import { formatDateTime, getErrorMessage } from "./utils";

export function TelegramSettings({
  session,
}: Readonly<{ session: AuthSession }>) {
  const linkCode = useMutation({
    mutationFn: () => createTelegramLinkCode(session.access_token),
  });

  return (
    <div className="space-y-3 border-t border-border pt-5">
      <h2 className="text-lg font-medium">Telegram</h2>
      <Button
        disabled={linkCode.isPending}
        onClick={() => linkCode.mutate()}
        type="button"
        variant="secondary"
      >
        Create Telegram link code
      </Button>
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
          linkCode.isPending
            ? "loading"
            : linkCode.isError
              ? "error"
              : linkCode.isSuccess
                ? "success"
                : "idle"
        }
        text={
          linkCode.error
            ? getErrorMessage(linkCode.error)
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
