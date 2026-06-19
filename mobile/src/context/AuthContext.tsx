import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from "react";
import type { Session } from "@supabase/supabase-js";
import * as Linking from "expo-linking";

import { api, apiAuth } from "../api/client";
import { supabase, supabaseEnabled } from "../lib/supabase";
import { getExpoPushToken } from "../lib/notifications";

const AUTH_WEB_BASE_URL = (
  process.env.EXPO_PUBLIC_AUTH_WEB_BASE_URL ?? "https://bizimanilarimiz.example.com"
).replace(/\/$/, "");

function buildPasswordResetRedirect(): string {
  return `${AUTH_WEB_BASE_URL}/reset-password`;
}

function buildEmailConfirmationRedirect(): string {
  return `${AUTH_WEB_BASE_URL}/auth-confirm`;
}

export type SignUpResult =
  | { status: "signed_in" }
  | { status: "confirm_email" };

// Auth state machine status values.
// "recovering" replaces the former passwordRecoveryMode boolean; route guards
// treat it as "do not enter (protected)/(tabs); force reset-password".
export type AuthStatus =
  | "idle"            // before hydration starts
  | "hydrating"       // supabase.auth.getSession() in flight
  | "authenticated"   // session present + token applied to api client
  | "unauthenticated" // no session
  | "refreshing"      // a 401-triggered refresh is in flight (transient)
  | "recovering"      // PASSWORD_RECOVERY event active
  | "error";          // env missing or unrecoverable auth error

export type AuthContextValue = {
  status: AuthStatus;
  session: Session | null;
  error: string | null;
  isAuthenticated: boolean;
  isBooting: boolean;
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string): Promise<SignUpResult>;
  requestPasswordReset(email: string): Promise<void>;
  updatePassword(newPassword: string): Promise<void>;
  signOut(): Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [status, setStatus] = useState<AuthStatus>("hydrating");
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bootstrappedUserIdRef = useRef<string | null>(null);
  const bootstrapInFlightRef = useRef<{ userId: string; promise: Promise<void> } | null>(null);
  // Ref kept in sync with status state so timeout callbacks can read the
  // current value without capturing a stale closure.
  const statusRef = useRef<AuthStatus>("hydrating");
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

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

    // Wire the 401 refresh handler: AuthContext owns session refresh;
    // the client calls this when it receives a 401.
    apiAuth.setRefreshHandler(async () => {
      setStatus("refreshing");
      const { data, error: refreshError } = await supabase.auth.refreshSession();
      if (refreshError || !data.session) {
        return null; // ensureRefresh returns null → onSessionLost fires
      }
      setSession(data.session);
      apiAuth.setAccessToken(data.session.access_token);
      setStatus("authenticated");
      return data.session.access_token;
    });

    apiAuth.setOnSessionLost(() => {
      void signOut();
    });

    if (!supabaseEnabled) {
      setError("EXPO_PUBLIC_SUPABASE_URL ve EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY gerekli.");
      setStatus("error");
      // Resolve the barrier so dev fallback (X-User-Id) requests are not blocked.
      apiAuth.markReady();
      return () => {
        mounted = false;
        apiAuth.setRefreshHandler(null);
        apiAuth.setOnSessionLost(null);
      };
    }

    // Hydration timeout safeguard — scoped to the initial boot phase.
    // If the auth state machine hasn't left hydrating/idle after 8 seconds,
    // force-unblock the barrier and surface an error so the app doesn't freeze.
    // This timeout is cleared on unmount and when the status transitions naturally.
    const hydrationTimeout = setTimeout(() => {
      if (
        mounted &&
        (statusRef.current === "idle" || statusRef.current === "hydrating")
      ) {
        setStatus("error");
        setError("Oturum durumu zaman aşımına uğradı.");
        apiAuth.markReady();
      }
    }, 8_000);

    supabase.auth.getSession().then(async ({ data, error: sessionError }) => {
      if (!mounted) return;
      if (sessionError) {
        setError(sessionError.message);
        setStatus("error");
        apiAuth.markReady();
        return;
      }
      setSession(data.session);
      if (data.session) {
        apiAuth.setAccessToken(data.session.access_token);
        setStatus("authenticated");
        apiAuth.markReady();
        ensureBootstrap(data.session).catch((err) => {
          console.warn("initial bootstrap failed:", err);
        });
      } else {
        setStatus("unauthenticated");
        apiAuth.markReady();
      }
    }).catch((err) => {
      if (!mounted) return;
      console.warn("getSession failed:", err);
      setStatus("error");
      apiAuth.markReady();
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === "PASSWORD_RECOVERY") {
        setSession(nextSession);
        if (nextSession) {
          apiAuth.setAccessToken(nextSession.access_token);
        }
        setStatus("recovering");
        return;
      }
      if (event === "SIGNED_OUT") {
        setSession(null);
        apiAuth.setAccessToken(null);
        apiAuth.resetReady();
        bootstrappedUserIdRef.current = null;
        bootstrapInFlightRef.current = null;
        setStatus("unauthenticated");
        apiAuth.markReady();
        return;
      }
      if (nextSession) {
        setSession(nextSession);
        apiAuth.setAccessToken(nextSession.access_token);
        setStatus("authenticated");
        apiAuth.markReady();
        ensureBootstrap(nextSession).catch((err) => {
          console.warn("bootstrap failed:", err);
        });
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
            setStatus("recovering");
          }
        } else if (code) {
          await supabase.auth.exchangeCodeForSession(code);
          if (type === "recovery" || url.includes("reset-password")) {
            setStatus("recovering");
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
      clearTimeout(hydrationTimeout);
      apiAuth.setRefreshHandler(null);
      apiAuth.setOnSessionLost(null);
      subscription.subscription.unsubscribe();
      linkingSub.remove();
    };
    // Auth subscriptions are intentionally installed once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    if (lower.includes("rate limit") || lower.includes("too many requests")) {
      return "Çok sık deneme yaptın. Lütfen biraz sonra tekrar dene.";
    }
    if (lower.includes("network") || lower.includes("fetch")) {
      return "Ağ hatası. Bağlantını kontrol et.";
    }
    // M-014: bilinmeyen ham backend mesajını kullanıcıya yansıtma; sadece
    // dev modda console'a düş, prod'da generic Türkçe fallback göster.
    if (__DEV__) {
      console.warn("[auth] translateAuthError: tanınmayan mesaj ->", message);
    }
    return "Bir hata oluştu. Lütfen tekrar dene.";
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
    const { data, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: buildEmailConfirmationRedirect(),
      },
    });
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
    // After password update, fetch the current session and run ensureBootstrap
    // so the backend /auth/session/supabase call is made before the first
    // authenticated request (otherwise /me, /couple return 401/404).
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session) {
      try {
        await ensureBootstrap(sessionData.session);
      } catch (bootstrapErr) {
        // Backend session sync failed — keep status as recovering so user can retry.
        setError("Oturum sunucuya kaydedilemedi. Lütfen tekrar deneyin.");
        throw bootstrapErr;
      }
      setSession(sessionData.session);
      apiAuth.setAccessToken(sessionData.session.access_token);
    }
    // Password updated → transition back to authenticated.
    setStatus("authenticated");
    apiAuth.markReady();
  }

  async function signOut() {
    setError(null);
    bootstrappedUserIdRef.current = null;
    bootstrapInFlightRef.current = null;
    apiAuth.setAccessToken(null);
    apiAuth.resetReady();

    // M-004: Cache + in-flight query temizliği. signOut sırasında bekleyen
    // query request'leri (özellikle 401 sonrası paralel olarak refresh
    // başarısız döndüğünde sıra bekleyenler) iptal edilmeli; yoksa barrier
    // kapalıyken `await authReady`'de sonsuza dek takılırlar. cancelQueries()
    // ilgili AbortController.abort() çağrılarını tetikler.
    // Mutations için RQ v5'te toplu cancel yok; clear() cache'i sıfırlar,
    // tamamlanan mutation'lar yeniden sign-in olmadan kaybolur (acceptable).
    try {
      const { queryClient } = await import("../lib/queryClient");
      await queryClient.cancelQueries();
      queryClient.clear();
    } catch {
      // queryClient not yet initialized — safe to ignore
    }

    // Do NOT call markReady() yet. Barrier kapalı kalır; auth state'i Supabase
    // event ile yerleştiğinde veya aşağıdaki watchdog ile açılır.
    if (supabaseEnabled) {
      // F3: Unregister push token so server stops delivering notifications to a
      // device no longer authenticated. Fire-and-forget: signOut must not block
      // on a potentially slow/failing network request (15 s timeout risk).
      void (async () => {
        try {
          const pushToken = await getExpoPushToken();
          if (pushToken) {
            await api.unregisterDevice(pushToken);
          }
        } catch {
          // Silently skip — device might lack notification permission or be offline.
        }
      })();

      // M-004: Watchdog — Supabase `onAuthStateChange("SIGNED_OUT")` event'i
      // tetiklenmezse (örn. ağ kesintisi, supabase-js iç hata) barrier sonsuza
      // kadar kapalı kalmasın. 3 saniye içinde event gelmezse manuel olarak
      // unauthenticated state'e geçip barrier'ı aç. Event geç gelirse ikinci
      // çağrı zararsız (markReady idempotent — promise zaten resolved).
      const watchdog = setTimeout(() => {
        if (statusRef.current !== "unauthenticated") {
          setSession(null);
          setStatus("unauthenticated");
        }
        apiAuth.markReady();
      }, 3_000);

      try {
        await supabase.auth.signOut();
        // onAuthStateChange("SIGNED_OUT") barrier'ı normalde burada açar.
        // Watchdog yine de aktif — event gelmezse safety net olarak çalışır.
      } catch (err) {
        // Supabase signOut başarısız olsa bile lokal state'i temizle.
        console.warn("supabase signOut failed:", err);
        clearTimeout(watchdog);
        setSession(null);
        setStatus("unauthenticated");
        apiAuth.markReady();
      }
    } else {
      setSession(null);
      setStatus("unauthenticated");
      apiAuth.markReady(); // dev fallback: unblock so X-User-Id requests proceed
    }

  }

  const value: AuthContextValue = {
    status,
    session,
    error,
    isAuthenticated: status === "authenticated",
    isBooting: status === "hydrating" || status === "idle",
    signIn,
    signUp,
    requestPasswordReset,
    updatePassword,
    signOut,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }
  return context;
}
