import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from "react";
import type { Session } from "@supabase/supabase-js";

import { api } from "../api/client";
import { supabase, supabaseEnabled } from "../lib/supabase";

type AuthContextValue = {
  session: Session | null;
  loading: boolean;
  error: string | null;
  requestOtp(email: string): Promise<void>;
  verifyOtp(email: string, token: string): Promise<void>;
  signOut(): Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    // 1C — Register auto-logout on 401/403
    api.setOnUnauthorized(() => signOut());

    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!mounted) return;
      if (!supabaseEnabled) {
        setError("EXPO_PUBLIC_SUPABASE_URL ve EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY gerekli.");
        setLoading(false);
        return;
      }
      setError(sessionError?.message ?? null);
      setSession(data.session);
      api.setAccessToken(data.session?.access_token ?? null);
      setLoading(false);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      api.setAccessToken(nextSession?.access_token ?? null);
    });

    return () => {
      mounted = false;
      api.setOnUnauthorized(null);
      subscription.subscription.unsubscribe();
    };
  }, []);

  async function syncBackendSession(nextSession: Session) {
    try {
      await api.bootstrapSession({
        access_token: nextSession.access_token,
        user_id: nextSession.user.id,
        email: nextSession.user.email ?? undefined,
        full_name:
          (nextSession.user.user_metadata?.full_name as string | undefined) ??
          (nextSession.user.user_metadata?.name as string | undefined),
      });
    } catch (err) {
      console.warn("syncBackendSession failed:", err);
    }
  }

  async function requestOtp(email: string) {
    if (!supabaseEnabled) {
      throw new Error("Supabase mobile env degerleri eksik.");
    }
    setError(null);
    const { error: otpError } = await supabase.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: true,
      },
    });
    if (otpError) {
      setError(otpError.message);
      throw otpError;
    }
  }

  async function verifyOtp(email: string, token: string) {
    if (!supabaseEnabled) {
      throw new Error("Supabase mobile env degerleri eksik.");
    }
    setError(null);
    // New users get a "signup" token, existing users get an "email" token.
    // Try "email" first, fall back to "signup" if it fails.
    let result = await supabase.auth.verifyOtp({ email, token, type: "email" });
    if (result.error) {
      result = await supabase.auth.verifyOtp({ email, token, type: "signup" });
    }
    const { data, error: verifyError } = result;
    if (verifyError) {
      setError(verifyError.message);
      throw verifyError;
    }
    if (data.session) {
      await syncBackendSession(data.session);
      setSession(data.session);
    }
  }

  async function signOut() {
    setError(null);
    if (supabaseEnabled) {
      await supabase.auth.signOut();
    }
    api.setAccessToken(null);
    setSession(null);
  }

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      loading,
      error,
      requestOtp,
      verifyOtp,
      signOut,
    }),
    [error, loading, session],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }
  return context;
}
