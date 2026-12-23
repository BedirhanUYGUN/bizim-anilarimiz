import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from "react";
import * as Linking from "expo-linking";

import { api, apiAuth, ApiError } from "../api/client";
import { getExpoPushToken, getClaimPushToken } from "../lib/notifications";
import { queryClient } from "../lib/queryClient";
import { clearSessionCache } from "../lib/relationshipCache";
import type { ClaimChallenge } from "../types/api";
import { parseAccountLink, parseInvitationLink } from "../lib/invitationLinks";
import { pendingInvitation, type PendingInvitation, type InvitationState } from "../lib/pendingInvitation";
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

export type ClaimLookupResult =
  | { status: "found"; challenge: ClaimChallenge }
  | { status: "not-found" | "permission-required" | "build-disabled" | "unavailable" };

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
  pendingInvite: PendingInvitation | null;
  invitationReady: boolean;
  invitationNotice: InvitationState["notice"];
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
  findClaimableAccount(requestPermission?: boolean): Promise<ClaimLookupResult>;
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
  const [invitationState, setInvitationState] = useState(pendingInvitation.getSnapshot());
  const [initialLinksReady, setInitialLinksReady] = useState(false);
  const recoveryActive = useRef(false);
  const recoveryIntent = useRef<{ token: string } | null>(null);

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
  // Şifre değişti, yeni oturum alınıyor: bu sürede 401 alan istekler sunucuda
  // iptal edilmiş yenileme anahtarını kullanmak yerine bu sonucu bekler.
  const passwordChange = useRef<Promise<string | null> | null>(null);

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
    setStatus(recoveryActive.current ? "recovering" : "authenticated");
    apiAuth.markReady();
    return next;
  }

  async function dropSession(keepRecovery = false) {
    const capturedRecovery = recoveryIntent.current;
    applySession(null);
    const generation = sessionGeneration.current;
    await persistSession(null, generation);
    if (generation !== sessionGeneration.current || capturedRecovery !== recoveryIntent.current) return false;
    if (!keepRecovery) {
      recoveryIntent.current = null;
      recoveryActive.current = false;
      setRecoveryToken(null);
    }
    return true;
  }

  useEffect(() => {
    let mounted = true;
    let foregroundLinkReceived = false;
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
      if (passwordChange.current) return passwordChange.current;
      const generation = sessionGeneration.current;
      setStatus("refreshing");
      try {
        const response = await api.refreshSession(current.refresh_token);
        if (!ownsSession(current, generation)) return null;
        const next = await adoptSession(response);
        return next?.access_token ?? null;
      } catch {
        // Yenileme sürerken şifre değiştiyse yeni oturum bekleniyor olabilir.
        if (passwordChange.current && generation === sessionGeneration.current) return passwordChange.current;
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
          setStatus(recoveryActive.current ? "recovering" : "unauthenticated");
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
            const dropped = await dropSession(recoveryActive.current);
            if (!mounted || !dropped) return;
            setStatus(recoveryActive.current ? "recovering" : "unauthenticated");
            apiAuth.markReady();
          }
          return;
        }

        setStatus(recoveryActive.current ? "recovering" : "authenticated");
        apiAuth.markReady();
      } catch (err) {
        if (!mounted || hydrationGeneration !== sessionGeneration.current) return;
        console.warn("oturum hidrasyonu basarisiz:", err);
        setStatus(recoveryActive.current ? "recovering" : "error");
        setError(friendlyError(err));
        apiAuth.markReady();
      }
    })();

    // Şifre sıfırlama derin bağlantısı: bizimanilarimiz://reset-password?token=...
    async function handleAuthDeepLink(url: string | null, coldStart = false) {
      if (!url) return;
      const account = parseAccountLink(url);
      const invitation = account ? null : parseInvitationLink(url);
      if (!account && !invitation) return;
      if (coldStart && foregroundLinkReceived) return;
      if (!coldStart) foregroundLinkReceived = true;
      if (account?.kind === "reset-password") {
        if (recoveryIntent.current?.token !== account.token) recoveryIntent.current = { token: account.token };
        recoveryActive.current = true;
        statusRef.current = "recovering";
        setRecoveryToken(account.token);
        setStatus("recovering");
        apiAuth.markReady();
        return;
      }
      if (account?.kind === "verify-email") {
        void api.verifyEmail(account.token).catch((err) => {
          console.warn("e-posta dogrulama basarisiz:", err);
        });
        return;
      }
      if (invitation) await pendingInvitation.remember(invitation);
    }

    const linkingSub = Linking.addEventListener("url", (event) => {
      void handleAuthDeepLink(event.url);
    });
    const unsubscribeInvitation = pendingInvitation.subscribe(() => {
      if (mounted) setInvitationState(pendingInvitation.getSnapshot());
    });
    // Resolve a possible reset link before routing a saved invitation. A late
    // storage read cannot overwrite a newer foreground intent (store generation).
    void Promise.all([
      pendingInvitation.hydrate(),
      Linking.getInitialURL().then((url) => handleAuthDeepLink(url, true)),
    ]).catch(() => {}).finally(() => {
      if (mounted) setInitialLinksReady(true);
    });

    return () => {
      mounted = false;
      sessionGeneration.current += 1;
      apiAuth.resetRefresh();
      clearTimeout(hydrationTimeout);
      apiAuth.setRefreshHandler(null);
      apiAuth.setOnSessionLost(null);
      linkingSub.remove();
      unsubscribeInvitation();
    };
    // Auth abonelikleri bilinçli olarak yalnızca mount'ta kurulur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const invitation = invitationState.invitation;
    if (!invitation) return;
    const timer = setTimeout(() => { void pendingInvitation.clear(invitation.code, "expired"); }, Math.max(0, invitation.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [invitationState]);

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
    let generation = sessionGeneration.current;
    const intent = recoveryIntent.current;
    const ownsFlow = () => generation === sessionGeneration.current && intent === recoveryIntent.current;
    const interrupted = () => new Error("Oturum akışı değişti. Güncel ekrandan devam et.");
    setError(null);
    try {
      const response = await api.register({ email, password, full_name: fullName });
      if (!ownsFlow()) throw interrupted();
      // Sunucu e-posta doğrulaması istiyorsa kullanıcıyı posta kutusuna yönlendir;
      // doğrulanana kadar bir sonraki girişi kabul etmeyecek.
      if (response.verification_required && !response.email_verified) {
        const dropping = dropSession();
        generation = sessionGeneration.current;
        if (!await dropping || generation !== sessionGeneration.current || recoveryIntent.current !== null) throw interrupted();
        setStatus("unauthenticated");
        apiAuth.markReady();
        return { status: "confirm_email" };
      }
      const adopting = adoptSession(response);
      generation = sessionGeneration.current;
      if (!await adopting || !ownsFlow()) throw interrupted();
      return { status: "signed_in" };
    } catch (err) {
      if (!ownsFlow()) throw interrupted();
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
    let generation = sessionGeneration.current;
    const intent = recoveryIntent.current;
    const email = sessionRef.current?.user.email;
    const ownsFlow = () => generation === sessionGeneration.current && intent === recoveryIntent.current;
    setError(null);
    try {
      await api.changePassword(currentPassword, newPassword);
    } catch (err) {
      if (!ownsFlow()) return;
      const friendly = friendlyError(err);
      setError(friendly);
      throw new Error(friendly);
    }
    // Sunucu şifre değişiminde tüm oturumları kapatır; elimizdeki refresh
    // token da artık geçersiz. Yeni şifreyle sessizce yeni bir oturum al.
    if (!ownsFlow()) return;
    let settle!: (token: string | null) => void;
    const relogin = new Promise<string | null>((resolve) => { settle = resolve; });
    passwordChange.current = relogin;
    try {
      if (email) {
        try {
          const response = await api.login({ email, password: newPassword });
          if (!ownsFlow()) return;
          const adopting = adoptSession(response);
          generation = sessionGeneration.current;
          await adopting;
          return;
        } catch {
          if (!ownsFlow()) return;
          // Otomatik yeniden giriş olmadıysa kullanıcı elle giriş yapar.
        }
      }
      const dropping = dropSession();
      generation = sessionGeneration.current;
      if (!await dropping || generation !== sessionGeneration.current || recoveryIntent.current !== null) return;
      setStatus("unauthenticated");
      apiAuth.markReady();
    } finally {
      settle(generation === sessionGeneration.current ? sessionRef.current?.access_token ?? null : null);
      if (passwordChange.current === relogin) passwordChange.current = null;
    }
  }

  async function completePasswordReset(token: string, newPassword: string) {
    const intent = recoveryIntent.current;
    const generation = sessionGeneration.current;
    const interrupted = () => new Error("Sıfırlama akışı değişti. Güncel bağlantıyla devam et.");
    const ownsRecovery = () => intent !== null && intent.token === token &&
      recoveryIntent.current === intent && sessionGeneration.current === generation;
    if (!ownsRecovery()) throw interrupted();
    setError(null);
    try {
      await api.resetPassword(token, newPassword);
    } catch (err) {
      if (!ownsRecovery()) throw interrupted();
      const friendly = friendlyError(err);
      setError(friendly);
      throw new Error(friendly);
    }
    if (!ownsRecovery()) throw interrupted();
    // Sıfırlama sonrası oturum açılmaz: kullanıcı yeni şifresiyle giriş yapar.
    if (!await dropSession()) throw interrupted();
    setStatus("unauthenticated");
    apiAuth.markReady();
  }

  async function findClaimableAccount(requestPermission = false): Promise<ClaimLookupResult> {
    setError(null);
    const tokenResult = await getClaimPushToken(requestPermission);
    if (tokenResult.status !== "ready") return { status: tokenResult.status };
    try {
      return { status: "found", challenge: await api.claimByDevice(tokenResult.token) };
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return { status: "not-found" };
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

    if (!await dropped || generation !== sessionGeneration.current || recoveryIntent.current !== null) return;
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
    pendingInvite: invitationState.invitation,
    invitationReady: initialLinksReady,
    invitationNotice: invitationState.notice,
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
