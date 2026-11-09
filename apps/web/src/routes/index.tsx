import { createFileRoute } from "@tanstack/react-router";
import { LandingPage } from "@/components/setup/landing-page";
import { SetupDashboard } from "@/components/setup/setup-dashboard";
import { useAuthSession } from "@/components/setup/use-auth-session";

export const Route = createFileRoute("/")({ component: SetupPage });

function SetupPage() {
  const auth = useAuthSession();
  return auth.session ? (
    <SetupDashboard session={auth.session} signOut={auth.signOut} />
  ) : (
    <LandingPage auth={auth} />
  );
}
