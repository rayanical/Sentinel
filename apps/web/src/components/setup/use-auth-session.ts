import { useEffect, useState } from "react";
import { hasSupabaseBrowserConfig } from "@/lib/env";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import type {
  AuthMode,
  AuthSession,
  AuthSessionResult,
  RequestState,
} from "./types";
import { getErrorMessage } from "./utils";

export function useAuthSession() {
  const [message, setMessage] = useState<string | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [status, setStatus] = useState<RequestState>("idle");

  useEffect(() => {
    if (!hasSupabaseBrowserConfig()) {
      return;
    }

    const supabase = getSupabaseBrowserClient();

    void supabase.auth.getSession().then((result: AuthSessionResult) => {
      setSession(result.data.session);
    });

    const { data } = supabase.auth.onAuthStateChange(
      (_event: string, nextSession: AuthSession | null) => {
        setSession(nextSession);
      },
    );

    return () => data.subscription.unsubscribe();
  }, []);

  async function submit(input: {
    email: string;
    mode: AuthMode;
    password: string;
  }) {
    setStatus("loading");
    setMessage(null);

    try {
      const supabase = getSupabaseBrowserClient();
      const credentials = { email: input.email, password: input.password };
      const result =
        input.mode === "sign-in"
          ? await supabase.auth.signInWithPassword(credentials)
          : await supabase.auth.signUp(credentials);

      if (result.error) {
        throw result.error;
      }

      setSession(result.data.session);
      setStatus("success");
      setMessage(
        result.data.session
          ? "Signed in."
          : "Account created. Check email if confirmations are enabled.",
      );
    } catch (error) {
      setStatus("error");
      setMessage(getErrorMessage(error));
    }
  }

  async function signOut() {
    setStatus("loading");

    try {
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.signOut();

      if (error) {
        throw error;
      }

      setSession(null);
      setStatus("idle");
      setMessage(null);
    } catch (error) {
      setStatus("error");
      setMessage(getErrorMessage(error));
    }
  }

  function clearMessage() {
    setMessage(null);
    setStatus("idle");
  }

  return { clearMessage, message, session, signOut, status, submit };
}
