import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  disconnectPlaidItem,
  exchangePlaidPublicToken,
  syncPlaidTransactions,
} from "@/lib/api";
import { plaidItemsQueryOptions, setupQueryKeys } from "@/lib/setup-queries";
import { Status } from "./status";
import type { AuthSession, RequestState } from "./types";
import { formatDateTime, getErrorMessage } from "./utils";

type LinkAction = {
  itemId?: string;
  mode: "connect" | "update";
};

export function BankSettings({ session }: Readonly<{ session: AuthSession }>) {
  const queryClient = useQueryClient();
  const [linkAction, setLinkAction] = useState<LinkAction | null>(null);
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pendingOpen, setPendingOpen] = useState(false);
  const [state, setState] = useState<RequestState>("idle");
  const {
    data: itemsData,
    error: itemsError,
    isError: itemsIsError,
    isFetching: itemsIsFetching,
    isPending: itemsIsPending,
    isSuccess: itemsIsSuccess,
    refetch: refetchItems,
  } = useQuery(plaidItemsQueryOptions(session.user.id, session.access_token));

  const invalidateItems = useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: setupQueryKeys.plaidItems(session.user.id),
      }),
    [queryClient, session.user.id],
  );

  const linkTokenMutation = useMutation({
    mutationFn: (action: LinkAction) =>
      action.mode === "update" && action.itemId
        ? createPlaidUpdateLinkToken(session.access_token, action.itemId)
        : createPlaidLinkToken(session.access_token),
  });
  const exchangeMutation = useMutation({
    mutationFn: (input: Parameters<typeof exchangePlaidPublicToken>[1]) =>
      exchangePlaidPublicToken(session.access_token, input),
    onSuccess: invalidateItems,
  });
  const recoveryMutation = useMutation({
    mutationFn: (itemId: string) =>
      confirmPlaidItemRecovery(session.access_token, itemId),
    onSuccess: invalidateItems,
  });
  const syncMutation = useMutation({
    mutationFn: () => syncPlaidTransactions(session.access_token),
    onSuccess: invalidateItems,
  });
  const disconnectMutation = useMutation({
    mutationFn: (itemId: string) =>
      disconnectPlaidItem(session.access_token, itemId),
    onSuccess: invalidateItems,
  });
  const exchangePublicToken = exchangeMutation.mutateAsync;
  const confirmRecovery = recoveryMutation.mutateAsync;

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
          const result = await confirmRecovery(linkAction.itemId);
          setState(result.recovered ? "success" : "error");
          setMessage(
            result.recovered
              ? "Bank connection restored and transactions synced."
              : "Plaid still reports a problem with this connection.",
          );
        } else {
          const result = await exchangePublicToken({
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
        }
        setLinkAction(null);
      } catch (error) {
        setState("error");
        setMessage(getErrorMessage(error));
      }
    },
    [confirmRecovery, exchangePublicToken, linkAction],
  );

  const handleExit = useCallback<PlaidLinkOnExit>((error) => {
    setPendingOpen(false);
    setLinkAction(null);

    if (error) {
      setState("error");
      setMessage(error.display_message || error.error_message);
      return;
    }

    setState("idle");
    setMessage(null);
  }, []);

  const { open, ready } = usePlaidLink({
    onExit: handleExit,
    onSuccess: handleSuccess,
    token: linkToken,
  });

  useEffect(() => {
    if (pendingOpen && ready) open();
  }, [open, pendingOpen, ready]);

  async function startLink(action: LinkAction) {
    setState("loading");
    setMessage(
      action.mode === "update"
        ? "Requesting a secure reconnect session..."
        : "Requesting Plaid Link token...",
    );

    try {
      const response = await linkTokenMutation.mutateAsync(action);
      setLinkAction(action);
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
      const result = await syncMutation.mutateAsync();
      setState("success");
      setMessage(
        `Synced ${result.synced.items} item(s): ${result.synced.added} added, ${result.synced.modified} modified, ${result.synced.removed} removed${result.synced.skipped ? `, ${result.synced.skipped} already syncing` : ""}.`,
      );
    } catch (error) {
      setState("error");
      setMessage(getErrorMessage(error));
    }
  }

  async function disconnect(itemId: string, institutionName: string | null) {
    if (
      !window.confirm(
        `Disconnect ${institutionName ?? "this bank"}? New transactions will no longer sync. Earlier transactions will remain available.`,
      )
    ) {
      return;
    }

    setState("loading");
    setMessage("Disconnecting bank...");
    try {
      await disconnectMutation.mutateAsync(itemId);
      setState("success");
      setMessage("Bank disconnected. Earlier transactions remain available.");
    } catch (error) {
      setState("error");
      setMessage(getErrorMessage(error));
    }
  }

  const busy =
    state === "loading" ||
    linkTokenMutation.isPending ||
    exchangeMutation.isPending ||
    recoveryMutation.isPending ||
    syncMutation.isPending ||
    disconnectMutation.isPending;

  return (
    <>
      <div className="flex flex-wrap gap-3">
        <Button
          disabled={busy}
          onClick={() => void startLink({ mode: "connect" })}
          type="button"
        >
          Connect bank
        </Button>
        <Button
          disabled={busy}
          onClick={() => void syncNow()}
          type="button"
          variant="secondary"
        >
          Sync now
        </Button>
      </div>
      <Status state={state} text={message} />
      <div className="space-y-3 border-t border-border pt-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-medium">Bank connections</h2>
          <Button
            disabled={itemsIsFetching}
            onClick={() => void refetchItems()}
            size="sm"
            type="button"
            variant="ghost"
          >
            Refresh
          </Button>
        </div>
        {itemsIsPending ? (
          <p className="text-sm text-muted-foreground">
            Loading connections...
          </p>
        ) : null}
        {itemsIsSuccess && itemsData.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No bank connections yet.
          </p>
        ) : null}
        {itemsData?.items.map((item) => (
          <div
            className="flex flex-wrap items-start justify-between gap-4 rounded-md border border-border p-4"
            key={item.id}
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {item.institutionName ?? "Plaid connection"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {item.status === "revoked"
                  ? "Disconnected. Earlier transactions remain available."
                  : item.itemErrorMessage
                    ? item.itemErrorMessage
                    : item.transactionsLastSyncedAt
                      ? `Last synced ${formatDateTime(item.transactionsLastSyncedAt)}`
                      : "Connected. Waiting for the first transaction update."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {item.needsUpdate ? (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void startLink(
                      item.status === "revoked"
                        ? { mode: "connect" }
                        : { itemId: item.id, mode: "update" },
                    )
                  }
                  size="sm"
                  type="button"
                >
                  {item.status === "revoked" ? "Connect again" : "Reconnect"}
                </Button>
              ) : (
                <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium text-muted-foreground">
                  {item.status === "revoked"
                    ? "Disconnected"
                    : item.status === "error"
                      ? "Temporarily unavailable"
                      : "Connected"}
                </span>
              )}
              {item.status !== "revoked" ? (
                <Button
                  disabled={busy}
                  onClick={() => void disconnect(item.id, item.institutionName)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Disconnect
                </Button>
              ) : null}
            </div>
          </div>
        ))}
        <Status
          state={itemsIsError ? "error" : "idle"}
          text={itemsError ? getErrorMessage(itemsError) : null}
        />
      </div>
    </>
  );
}
