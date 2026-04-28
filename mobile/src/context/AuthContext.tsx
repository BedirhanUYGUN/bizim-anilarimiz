import { createContext, useContext, useEffect, useMemo, useRef, useState, type PropsWithChildren } from "react";
import type { Session } from "@supabase/supabase-js";
import * as Linking from "expo-linking";

import { api } from "../api/client";
import { supabase, supabaseEnabled } from "../lib/supabase";

const PASSWORD_RESET_WEB_URL =
  "https://bizimanilarimiz.example.com/reset-password";

function buildPasswordResetRedirect(): string {
  return PASSWORD_RESET_WEB_URL;
}

export type SignUpResult =
  | { status: "signed_in" }
  | { status: "confirm_email" };

type AuthContextValue = {
  session: Session | null;
  loading: boolean;
  error: string | null;
  passwordRecoveryMode: boolean;
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string): Promise<SignUpResult>;
  requestPasswordReset(email: string): Promise<void>;
  updatePassword(newPassword: string): Promise<void>;
  signOut(): Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const bootstrappedUserIdRef = useRef<string | null>(null);
  const bootstrapInFlightRef = useRef<{ userId: string; promise: Promise<void> } | null>(null);

  function ensureBootstrap(nextSession: Session): Promise<void> {
    const userId = nextSession.user.id;
    if (bootstrappedUserIdRef.current === userId) {
      return Promise.resolve();
    }
    const inFlight = bootstrapInFlightRef.current;
    if (inFlight && inFlight.userId === userId) {
      return inFlight.promise;
    }
    const promise = (async () => {
      try {
        await syncBackendSession(nextSession);
        bootstrappedUserIdRef.current = userId;
      } finally {
        if (bootstrapInFlightRef.current?.userId === userId) {
          bootstrapInFlightRef.current = null;
        }
      }
    })();
    bootstrapInFlightRef.current = { userId, promise };
    return promise;
  }

  useEffect(() => {
    let mounted = true;

    api.setOnUnauthorized(() => signOut());

    supabase.auth.getSession().then(async ({ data, error: sessionError }) => {
      if (!mounted) return;
      if (!supabaseEnabled) {
        setError("EXPO_PUBLIC_SUPABASE_URL ve EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY gerekli.");
        setLoading(false);
        return;
      }
      setError(sessionError?.message ?? null);
      setSession(data.session);
      api.setAccessToken(data.session?.access_token ?? null);
      if (data.session) {
        try {
          await ensureBootstrap(data.session);
        } catch (err) {
          console.warn("initial bootstrap failed:", err);
        }
      }
      if (mounted) {
        setLoading(false);
      }
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === "PASSWORD_RECOVERY") {
        setPasswordRecoveryMode(true);
      }
      setSession(nextSession);
      api.setAccessToken(nextSession?.access_token ?? null);
      if (nextSession) {
        ensureBootstrap(nextSession).catch((err) => {
          console.warn("bootstrap failed:", err);
        });
      } else {
        bootstrappedUserIdRef.current = null;
        bootstrapInFlightRef.current = null;
      }
    });

    async function handleAuthDeepLink(url: string | null) {
      if (!url || !supabaseEnabled) return;

      const fragment = url.split("#")[1];
      const queryPart = url.split("?")[1]?.split("#")[0];
      const params = new URLSearchParams(fragment ?? queryPart ?? "");

      const accessToken = params.get("access_token");
      const refreshToken = params.get("refresh_token");
      const type = params.get("type");
      const code = params.get("code");

      try {
        if (accessToken && refreshToken) {
          await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (type === "recovery") {
            setPasswordRecoveryMode(true);
          }
        } else if (code) {
          await supabase.auth.exchangeCodeForSession(code);
          if (type === "recovery" || url.includes("reset-password")) {
            setPasswordRecoveryMode(true);
          }
        }
      } catch (err) {
        console.warn("handleAuthDeepLink failed:", err);
      }
    }

    const linkingSub = Linking.addEventListener("url", (event) => {
      handleAuthDeepLink(event.url);
    });
    Linking.getInitialURL().then((url) => handleAuthDeepLink(url));

    return () => {
      mounted = false;
      api.setOnUnauthorized(null);
      subscription.subscription.unsubscribe();
      linkingSub.remove();
    };
  }, []);

  async function syncBackendSession(nextSession: Session): Promise<void> {
    await api.bootstrapSession({
      access_token: nextSession.access_token,
      user_id: nextSession.user.id,
      email: nextSession.user.email ?? undefined,
      full_name:
        (nextSession.user.user_metadata?.full_name as string | undefined) ??
        (nextSession.user.user_metadata?.name as string | undefined),
    });
  }

  function translateAuthError(message: string): string {
    const lower = message.toLowerCase();
    if (lower.includes("invalid login") || lower.includes("invalid credentials")) {
      return "Email veya şifre hatalı.";
    }
    if (lower.includes("already registered") || lower.includes("user already")) {
      return "Bu email zaten kayıtlı. Giriş yapmayı dene.";
    }
    if (lower.includes("email not confirmed")) {
      return "Email onayı gerekiyor. Mail kutunu kontrol et.";
    }
    if (lower.includes("password")) {
      return "Şifre geçersiz. En az 6 karakter olmalı.";
    }
    return message;
  }

  async function signIn(email: string, password: string) {
    if (!supabaseEnabled) {
      throw new Error("Supabase mobile env değerleri eksik.");
    }
    setError(null);
    const { data, error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (signInError) {
      const friendly = translateAuthError(signInError.message);
      setError(friendly);
      throw new Error(friendly);
    }
    if (data.session) {
      await ensureBootstrap(data.session);
    }
  }

  async function signUp(email: string, password: string): Promise<SignUpResult> {
    if (!supabaseEnabled) {
      throw new Error("Supabase mobile env değerleri eksik.");
    }
    setError(null);
    const { data, error: signUpError } = await supabase.auth.signUp({ email, password });
    if (signUpError) {
      const friendly = translateAuthError(signUpError.message);
      setError(friendly);
      throw new Error(friendly);
    }
    if (data.session) {
      await ensureBootstrap(data.session);
      return { status: "signed_in" };
    }
    return { status: "confirm_email" };
  }

  async function requestPasswordReset(email: string) {
    if (!supabaseEnabled) {
      throw new Error("Supabase mobile env değerleri eksik.");
    }
    setError(null);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: buildPasswordResetRedirect(),
    });
    if (resetError) {
      const friendly = translateAuthError(resetError.message);
      setError(friendly);
      throw new Error(friendly);
    }
  }

  async function updatePassword(newPassword: string) {
    if (!supabaseEnabled) {
      throw new Error("Supabase mobile env değerleri eksik.");
    }
    setError(null);
    const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
    if (updateError) {
      const friendly = translateAuthError(updateError.message);
      setError(friendly);
      throw new Error(friendly);
    }
    setPasswordRecoveryMode(false);
  }

  async function signOut() {
    setError(null);
    setPasswordRecoveryMode(false);
    bootstrappedUserIdRef.current = null;
    bootstrapInFlightRef.current = null;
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
      passwordRecoveryMode,
      signIn,
      signUp,
      requestPasswordReset,
      updatePassword,
      signOut,
    }),
    [error, loading, session, passwordRecoveryMode],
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
