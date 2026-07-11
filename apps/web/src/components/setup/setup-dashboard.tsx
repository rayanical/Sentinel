import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { BankSettings } from "./bank-settings";
import { TelegramSettings } from "./telegram-settings";
import { TimezoneSettings } from "./timezone-settings";
import type { AuthSession } from "./types";
import { WalletTelemetrySettings } from "./wallet-telemetry-settings";

export function SetupDashboard({
  session,
  signOut,
}: Readonly<{
  session: AuthSession;
  signOut: () => Promise<void>;
}>) {
  const queryClient = useQueryClient();

  async function handleSignOut() {
    await signOut();
    queryClient.removeQueries({ queryKey: ["setup", session.user.id] });
  }

  return (
    <section className="mt-8 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Signed in as {session.user.email ?? session.user.id}
        </p>
        <Button
          onClick={() => void handleSignOut()}
          type="button"
          variant="ghost"
        >
          Sign out
        </Button>
      </div>
      <BankSettings session={session} />
      <TimezoneSettings session={session} />
      <TelegramSettings session={session} />
      <WalletTelemetrySettings session={session} />
    </section>
  );
}
