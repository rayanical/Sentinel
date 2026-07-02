import { useState } from "react";
import { Button } from "@/components/ui/button";
import { hasSupabaseBrowserConfig } from "@/lib/env";
import { Status } from "./status";
import type { AuthMode } from "./types";
import type { useAuthSession } from "./use-auth-session";

export function AuthForm({
  auth,
}: Readonly<{ auth: ReturnType<typeof useAuthSession> }>) {
  const [email, setEmail] = useState("");
  const [mode, setMode] = useState<AuthMode>("sign-in");
  const [password, setPassword] = useState("");

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await auth.submit({ email, mode, password });
  }

  if (!hasSupabaseBrowserConfig()) {
    return (
      <p className="mt-6 rounded-md border border-border p-4 text-sm">
        Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY.
      </p>
    );
  }

  return (
    <section className="mt-8">
      <h2 className="text-lg font-medium">
        {mode === "sign-in" ? "Sign in" : "Create account"}
      </h2>
      <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
        <label className="block text-sm font-medium">
          Email
          <input
            autoComplete="email"
            className="mt-2 h-10 w-full rounded-md border border-border px-3"
            onChange={(event) => setEmail(event.target.value)}
            required
            type="email"
            value={email}
          />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input
            autoComplete={
              mode === "sign-in" ? "current-password" : "new-password"
            }
            className="mt-2 h-10 w-full rounded-md border border-border px-3"
            minLength={6}
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
        </label>
        <div className="flex flex-wrap gap-3">
          <Button disabled={auth.status === "loading"} type="submit">
            {mode === "sign-in" ? "Sign in" : "Create account"}
          </Button>
          <Button
            onClick={() =>
              setMode((current) =>
                current === "sign-in" ? "sign-up" : "sign-in",
              )
            }
            type="button"
            variant="secondary"
          >
            {mode === "sign-in" ? "Create account" : "Use sign in"}
          </Button>
        </div>
      </form>
      <Status state={auth.status} text={auth.message} />
    </section>
  );
}
