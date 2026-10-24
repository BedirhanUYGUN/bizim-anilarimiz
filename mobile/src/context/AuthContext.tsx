import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from "react";
import * as Linking from "expo-linking";

import { api, apiAuth, ApiError } from "../api/client";
import { getExpoPushToken } from "../lib/notifications";
import { queryClient } from "../lib/queryClient";
import { clearSessionCache } from "../lib/relationshipCache";
import type { ClaimChallenge } from "../types/api";
import {
  clearSession,
  isExpiringSoon,
  loadSession,
  saveSession,
  sessionFromResponse,
  type AppSession,
} from "../lib/session";

export type SignUpResult =
  | { status: "signed_in" }
  | { status: "confirm_email" };

// Oturum durum makinesi.
// "recovering": şifre sıfırlama bağlantısıyla girildi; route guard'lar bu
// durumda korumalı ekranlara girişi engeller ve reset-password'e yönlendirir.
export type AuthStatus =
  | "idle"            // hidrasyon başlamadan önce
  | "hydrating"       // cihazdaki oturum okunuyor
  | "authenticated"   // oturum var ve token api client'a verildi
  | "unauthenticated" // oturum yok
  | "refreshing"      // 401 sonrası token yenileme sürüyor (geçici)
  | "recovering"      // şifre sıfırlama bağlantısı açık
  | "error";          // kurtarılamaz oturum hatası

export type AuthContextValue = {
  status: AuthStatus;
  session: AppSession | null;
  error: string | null;
  isAuthenticated: boolean;
  isBooting: boolean;
  /** Şifre sıfırlama bağlantısından gelen tek kullanımlık token. */
  recoveryToken: string | null;
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, password: string, fullName?: string): Promise<SignUpResult>;
  requestPasswordReset(email: string): Promise<void>;
  /** Giriş yapmış kullanıcının şifresini değiştirir; mevcut şifre zorunludur. */
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  /** Sıfırlama bağlantısındaki token ile yeni şifre belirler. */
  completePasswordReset(token: string, newPassword: string): Promise<void>;
  /**
   * Taşınan bir hesap bu cihazda tanınıyor mu? Tanınıyorsa sahiplenme ekranının
   * ihtiyaç duyduğu bilgiyi döndürür, tanınmıyorsa null.
   */
  findClaimableAccount(): Promise<ClaimChallenge | null>;
  /** Sahiplenmeyi tamamla: yeni şifreyi kaydet ve doğrudan oturum aç. */
  completeAccountClaim(claimToken: string, password: string): Promise<void>;
  signOut(): Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

/** Sunucu mesajlarını kullanıcıya gösterilecek Türkçe metne çevir. */
function friendlyError(err: unknown): string {
  if (err instanceof ApiError) {
    // Backend mesajları zaten Türkçe ve kullanıcıya yönelik; ağ katmanı
    // hataları için kendi metnimizi veriyoruz.
    if (err.status === 0) {
      return err.detail;
    }
    if (err.status === 429) {
      return "Çok sık deneme yaptın. Lütfen biraz sonra tekrar dene.";
    }
    if (err.status >= 500) {
      return "Sunucuya ulaşılamadı. Lütfen biraz sonra tekrar dene.";
    }
    return err.detail;
  }
  if (__DEV__) {
    console.warn("[auth] beklenmeyen hata:", err);
  }
  return "Bir hata oluştu. Lütfen tekrar dene.";
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [status, setStatus] = useState<AuthStatus>("hydrating");
  const [session, setSession] = useState<AppSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recoveryToken, setRecoveryToken] = useState<string | null>(null);

  // Timeout callback'leri güncel durumu okuyabilsin diye state ile eşlenen ref.
  const statusRef = useRef<AuthStatus>("hydrating");
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Yenileme akışı, React state'inin gecikmesine bağlı kalmasın diye
  // refresh token ayrıca ref'te tutulur.
  const sessionRef = useRef<AppSession | null>(null);
  const sessionGeneration = useRef(0);
  const sessionWrite = useRef<Promise<void>>(Promise.resolve());

  function applySession(next: AppSession | null) {
    if (sessionRef.current?.user.id !== next?.user.id) {
      sessionGeneration.current += 1;
      apiAuth.resetRefresh();
      clearSessionCache(queryClient);
    }
    sessionRef.current = next;
    setSession(next);
    apiAuth.setAccessToken(next?.access_token ?? null);
  }

  function persistSession(next: AppSession | null, generation: number): Promise<void> {
    // Native storage writes cannot be aborted. Keep the latest save/clear
    // behind any write already in progress so stale credentials cannot win.
    const write = sessionWrite.current.catch(() => {}).then(async () => {
      if (generation !== sessionGeneration.current) return;
      if (next) await saveSession(next);
      else await clearSession();
    });
    sessionWrite.current = write;
    return write;
  }

  async function adoptSession(response: Parameters<typeof sessionFromResponse>[0]) {
    const next = sessionFromResponse(response);
    applySession(next);
    const generation = sessionGeneration.current;
    await persistSession(next, generation);
    if (generation !== sessionGeneration.current || sessionRef.current !== next) return null;
    setStatus("authenticated");
    apiAuth.markReady();
    return next;
  }

  async function dropSession() {
    applySession(null);
    const generation = sessionGeneration.current;
    await persistSession(null, generation);
    if (generation !== sessionGeneration.current) return false;
    setRecoveryToken(null);
    return true;
  }

  useEffect(() => {
    let mounted = true;
    let hydrationGeneration = sessionGeneration.current;

    function ownsSession(current: AppSession, generation: number) {
      return mounted && generation === sessionGeneration.current &&
        sessionRef.current?.user.id === current.user.id &&
        sessionRef.current?.refresh_token === current.refresh_token;
    }

    // 401 aldığında client bunu çağırır. Tek uçuş (single-flight) mantığı
    // client tarafında; burada yalnızca yenileme işini yapıyoruz.
    apiAuth.setRefreshHandler(async () => {
      const current = sessionRef.current;
      if (!current?.refresh_token) return null;
      const generation = sessionGeneration.current;
      setStatus("refreshing");
      try {
        const response = await api.refreshSession(current.refresh_token);
        if (!ownsSession(current, generation)) return null;
        const next = await adoptSession(response);
        return next?.access_token ?? null;
      } catch {
        // Yenileme başarısız: client onSessionLost'u tetikler.
        return null;
      }
    });

    apiAuth.setOnSessionLost(() => {
      // Logout cleanup may itself receive 401 after the identity was dropped.
      // It must not recursively start another logout and cleanup request.
      if (sessionRef.current) void signOut();
    });

    // Hidrasyon zaman aşımı güvenliği: 8 saniyede oturum durumu yerleşmezse
    // barrier'ı aç ve hatayı göster; uygulama açılışta donmasın.
    const hydrationTimeout = setTimeout(() => {
      if (mounted && (statusRef.current === "idle" || statusRef.current === "hydrating")) {
        setStatus("error");
        setError("Oturum durumu zaman aşımına uğradı.");
        apiAuth.markReady();
      }
    }, 8_000);

    (async () => {
      try {
        const stored = await loadSession();
        if (!mounted || hydrationGeneration !== sessionGeneration.current) return;

        if (!stored) {
          applySession(null);
          setStatus("unauthenticated");
          apiAuth.markReady();
          return;
        }

        applySession(stored);
        hydrationGeneration = sessionGeneration.current;

        if (isExpiringSoon(stored)) {
          // Access token bitmiş ya da bitmek üzere: açılışta bir kez yenile.
          try {
            const response = await api.refreshSession(stored.refresh_token);
            if (!ownsSession(stored, hydrationGeneration)) return;
            await adoptSession(response);
          } catch {
            if (!ownsSession(stored, hydrationGeneration)) return;
            const dropped = await dropSession();
            if (!mounted || !dropped) return;
            setStatus("unauthenticated");
            apiAuth.markReady();
          }
          return;
        }

        setStatus("authenticated");
        apiAuth.markReady();
      } catch (err) {
        if (!mounted || hydrationGeneration !== sessionGeneration.current) return;
        console.warn("oturum hidrasyonu basarisiz:", err);
        setStatus("error");
        setError(friendlyError(err));
        apiAuth.markReady();
      }
    })();

    // Şifre sıfırlama derin bağlantısı: bizimanilarimiz://reset-password?token=...
    function handleAuthDeepLink(url: string | null) {
      if (!url) return;
      const queryPart = url.split("?")[1]?.split("#")[0];
      const fragment = url.split("#")[1];
      const params = new URLSearchParams(queryPart ?? fragment ?? "");
      const token = params.get("token");
      if (!token) return;

      if (url.includes("reset-password")) {
        setRecoveryToken(token);
        setStatus("recovering");
        apiAuth.markReady();
        return;
      }
      if (url.includes("verify-email")) {
        void api.verifyEmail(token).catch((err) => {
          console.warn("e-posta dogrulama basarisiz:", err);
        });
      }
    }

    const linkingSub = Linking.addEventListener("url", (event) => {
      handleAuthDeepLink(event.url);
    });
    void Linking.getInitialURL().then(handleAuthDeepLink);

    return () => {
      mounted = false;
      sessionGeneration.current += 1;
      apiAuth.resetRefresh();
      clearTimeout(hydrationTimeout);
      apiAuth.setRefreshHandler(null);
      apiAuth.setOnSessionLost(null);
      linkingSub.remove();
    };
    // Auth abonelikleri bilinçli olarak yalnızca mount'ta kurulur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function signIn(email: string, password: string) {
    setError(null);
    try {
      await adoptSession(await api.login({ email, password }));
    } catch (err) {
      const friendly = friendlyError(err);
      setError(friendly);
      throw new Error(friendly);
    }
  }

  async function signUp(email: string, password: string, fullName?: string): Promise<SignUpResult> {
    setError(null);
    try {
      const response = await api.register({ email, password, full_name: fullName });
      await adoptSession(response);
      // Sunucu e-posta doğrulaması istiyorsa kullanıcıyı posta kutusuna yönlendir;
      // doğrulanana kadar bir sonraki girişi kabul etmeyecek.
      if (response.verification_required && !response.email_verified) {
        return { status: "confirm_email" };
      }
      return { status: "signed_in" };
    } catch (err) {
      const friendly = friendlyError(err);
      setError(friendly);
      throw new Error(friendly);
    }
  }

  async function requestPasswordReset(email: string) {
    setError(null);
    try {
      await api.requestPasswordReset(email);
    } catch (err) {
      const friendly = friendlyError(err);
      setError(friendly);
      throw new Error(friendly);
    }
  }

  async function changePassword(currentPassword: string, newPassword: string) {
    setError(null);
    try {
      await api.changePassword(currentPassword, newPassword);
    } catch (err) {
      const friendly = friendlyError(err);
      setError(friendly);
      throw new Error(friendly);
    }
    // Sunucu şifre değişiminde tüm oturumları kapatır; elimizdeki refresh
    // token da artık geçersiz. Yeni şifreyle sessizce yeni bir oturum al.
    const email = sessionRef.current?.user.email;
    if (email) {
      try {
        await adoptSession(await api.login({ email, password: newPassword }));
        return;
      } catch {
        // Otomatik yeniden giriş olmadıysa kullanıcı elle giriş yapar.
      }
    }
    await dropSession();
    setStatus("unauthenticated");
    apiAuth.markReady();
  }

  async function completePasswordReset(token: string, newPassword: string) {
    setError(null);
    try {
      await api.resetPassword(token, newPassword);
    } catch (err) {
      const friendly = friendlyError(err);
      setError(friendly);
      throw new Error(friendly);
    }
    setRecoveryToken(null);
    // Sıfırlama sonrası oturum açılmaz: kullanıcı yeni şifresiyle giriş yapar.
    await dropSession();
    setStatus("unauthenticated");
    apiAuth.markReady();
  }

  async function findClaimableAccount(): Promise<ClaimChallenge | null> {
    setError(null);
    const pushToken = await getExpoPushToken();
    if (!pushToken) {
      // Bildirim izni yok ya da cihaz jeton üretemiyor: bu yol kapalı,
      // kullanıcı şifre sıfırlama ile devam eder.
      return null;
    }
    try {
      return await api.claimByDevice(pushToken);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return null;
      }
      const friendly = friendlyError(err);
      setError(friendly);
      throw new Error(friendly);
    }
  }

  async function completeAccountClaim(claimToken: string, password: string) {
    setError(null);
    try {
      await adoptSession(await api.claimComplete(claimToken, password));
    } catch (err) {
      const friendly = friendlyError(err);
      setError(friendly);
      throw new Error(friendly);
    }
  }

  async function signOut() {
    setError(null);
    const refreshToken = sessionRef.current?.refresh_token ?? null;
    const logoutAccessToken = sessionRef.current?.access_token ?? null;
    sessionGeneration.current += 1;
    apiAuth.resetRefresh();

    // Drop the identity before network IO; a new refresh must not capture the
    // signing-out user's token with the new generation.
    const dropped = dropSession();
    const generation = sessionGeneration.current;
    apiAuth.resetReady();

    // F3: Cihaz artık yetkili değil; sunucu bu cihaza bildirim göndermesin.
    // Ateşle-unut: signOut yavaş bir ağ isteğinde bloke olmamalı.
    void (async () => {
      try {
        const pushToken = await getExpoPushToken();
        if (pushToken && logoutAccessToken && generation === sessionGeneration.current) {
          await api.unregisterDevice(pushToken, logoutAccessToken);
        }
      } catch {
        // Bildirim izni yok ya da çevrimdışı — sessizce geç.
      }
    })();

    // Sunucudaki refresh token'ı iptal et. Başarısız olsa bile yereli temizle:
    // kullanıcı çıkış yapmış sayılır, token en geç süresi dolunca ölür.
    if (refreshToken) {
      try {
        await api.logout(refreshToken);
      } catch (err) {
        if (__DEV__) {
          console.warn("[auth] cikis sunucuya bildirilemedi:", err);
        }
      }
    }

    await dropped;
    if (generation !== sessionGeneration.current) return;
    setStatus("unauthenticated");
    apiAuth.markReady();
  }

  const value: AuthContextValue = {
    status,
    session,
    error,
    isAuthenticated: status === "authenticated",
    isBooting: status === "hydrating" || status === "idle",
    recoveryToken,
    signIn,
    signUp,
    requestPasswordReset,
    changePassword,
    completePasswordReset,
    findClaimableAccount,
    completeAccountClaim,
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
