import { createFileRoute } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-3xl flex-col justify-center px-6 py-12">
      <div className="mb-6 flex size-12 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <ShieldCheck aria-hidden="true" />
      </div>
      <p className="mb-3 text-sm font-medium text-muted-foreground">
        Sentinel is waking up.
      </p>
      <h1 className="text-4xl font-semibold tracking-tight">
        Your financial bodyguard, built like a sharp friend in your pocket.
      </h1>
      <p className="mt-4 max-w-2xl text-lg leading-8 text-muted-foreground">
        The first version will focus on chat, alerts, user context, and safe
        investigation handoffs between the web app, Hono API, Supabase, and Eve.
      </p>
      <div className="mt-8">
        <Button type="button">Start with onboarding</Button>
      </div>
    </main>
  );
}
