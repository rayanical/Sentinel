import { createFileRoute } from "@tanstack/react-router";
import { AuthForm } from "@/components/setup/auth-form";
import { SetupDashboard } from "@/components/setup/setup-dashboard";
import { useAuthSession } from "@/components/setup/use-auth-session";

export const Route = createFileRoute("/")({
  component: SetupPage,
});

function SetupPage() {
  const auth = useAuthSession();

  return (
    <main className="mx-auto min-h-svh w-full max-w-2xl px-6 py-10">
      <h1 className="text-2xl font-semibold">Sentinel setup</h1>
      <p className="mt-2 text-muted-foreground">
        Sign in, connect a Plaid Sandbox bank, then run one transaction sync.
      </p>

      {auth.session ? (
        <SetupDashboard session={auth.session} signOut={auth.signOut} />
      ) : (
        <AuthForm auth={auth} />
      )}
    </main>
  );
}
