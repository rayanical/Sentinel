import { useState } from "react";
import { Button } from "@/components/ui/button";
import { hasSupabaseBrowserConfig } from "@/lib/env";
import { Status } from "./status";
import type { AuthMode } from "./types";
import type { useAuthSession } from "./use-auth-session";

export function AuthForm({
  auth,
  initialMode = "sign-in",
}: Readonly<{
  auth: ReturnType<typeof useAuthSession>;
  initialMode?: AuthMode;
}>) {
  const [email, setEmail] = useState("");
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [password, setPassword] = useState("");

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await auth.submit({ email, mode, password });
  }

  if (!hasSupabaseBrowserConfig()) {
    return (
      <section className="mt-6" aria-labelledby="auth-heading">
        <h2 id="auth-heading" className="text-xl font-semibold">
          Account setup unavailable
        </h2>
        <p className="mt-4 rounded-md border border-border p-4 text-sm">
          Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY.
        </p>
      </section>
    );
  }

  return (
    <section className="mt-8" aria-labelledby="auth-heading">
      <div>
        <h2
          id="auth-heading"
          className="text-2xl font-semibold tracking-tight text-[#20231f]"
        >
          {mode === "sign-in" ? "Welcome back" : "Create your account"}
        </h2>
        <p className="mt-2 text-sm leading-6 text-[#70766d]">
          {mode === "sign-in"
            ? "Sign in to continue to Sentinel."
            : "Get started with your email and password."}
        </p>
      </div>
      <form className="mt-7 space-y-5" onSubmit={handleSubmit}>
        <label className="block text-sm font-medium text-[#343a33]">
          Email address
          <input
            autoComplete="email"
            className="mt-2 h-12 w-full rounded-lg border border-[#dedfd9] bg-white px-3.5 text-sm text-[#20231f] outline-none transition placeholder:text-[#a3a8a0] focus:border-[#818e79] focus:ring-2 focus:ring-[#dce5d7]"
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            required
            type="email"
            value={email}
          />
        </label>
        <label className="block text-sm font-medium text-[#343a33]">
          Password
          <input
            autoComplete={
              mode === "sign-in" ? "current-password" : "new-password"
            }
            className="mt-2 h-12 w-full rounded-lg border border-[#dedfd9] bg-white px-3.5 text-sm text-[#20231f] outline-none transition placeholder:text-[#a3a8a0] focus:border-[#818e79] focus:ring-2 focus:ring-[#dce5d7]"
            minLength={6}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={
              mode === "sign-in"
                ? "Enter your password"
                : "At least 6 characters"
            }
            required
            type="password"
            value={password}
          />
        </label>
        <Button
          className="h-12 w-full rounded-lg bg-[#26372b] text-white hover:bg-[#354b3a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#526d56]"
          disabled={auth.status === "loading"}
          type="submit"
        >
          {auth.status === "loading"
            ? "Please wait..."
            : mode === "sign-in"
              ? "Sign in"
              : "Create account"}
        </Button>
      </form>
      <Status state={auth.status} text={auth.message} />
      <p className="mt-6 text-center text-sm text-[#70766d]">
        {mode === "sign-in" ? "New to Sentinel? " : "Already have an account? "}
        <button
          className="font-semibold text-[#344c38] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#526d56]"
          onClick={() => {
            auth.clearMessage();
            setMode((current) =>
              current === "sign-in" ? "sign-up" : "sign-in",
            );
          }}
          type="button"
        >
          {mode === "sign-in" ? "Create an account" : "Sign in"}
        </button>
      </p>
    </section>
  );
}
