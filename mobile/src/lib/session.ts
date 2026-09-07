// KRİTİK: Bu polyfill en üstte kalmalı — global.crypto.getRandomValues'u
// Hermes runtime'a enjekte eder. secureStorage.ts'deki AES anahtar üretimi
// buna bağlıdır; sıralaması değiştirilmemelidir.
import "react-native-get-random-values";
import "react-native-url-polyfill/auto";

import { secureStorage } from "./secureStorage";

/**
 * Cihazda saklanan oturum.
 *
 * `user` alanı, uygulamanın her yerinde `session?.user.id` biçiminde okunur;
 * bu şekil bilinçli olarak korunuyor.
 */
export type AppSession = {
  user: {
    id: string;
    email: string | null;
  };
  access_token: string;
  refresh_token: string;
  /** Access token'ın son kullanma anı (ms, epoch). */
  expires_at: number;
};

const SESSION_KEY = "bizim-anilarimiz.session";

/** Access token'ı bitmeden bu kadar önce yenilemeye başla. */
const REFRESH_MARGIN_MS = 60_000;

export function isExpiringSoon(session: AppSession | null): boolean {
  if (!session) return true;
  return session.expires_at - REFRESH_MARGIN_MS <= Date.now();
}

export async function loadSession(): Promise<AppSession | null> {
  try {
    const raw = await secureStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AppSession>;
    if (
      typeof parsed?.access_token !== "string" ||
      typeof parsed?.refresh_token !== "string" ||
      typeof parsed?.user?.id !== "string"
    ) {
      // Bozuk kayıt: temizle ve oturumsuz başla.
      await clearSession();
      return null;
    }
    return {
      user: { id: parsed.user.id, email: parsed.user.email ?? null },
      access_token: parsed.access_token,
      refresh_token: parsed.refresh_token,
      expires_at: typeof parsed.expires_at === "number" ? parsed.expires_at : 0,
    };
  } catch {
    // Şifre çözme / JSON hatası: oturumu düşür, kullanıcı yeniden giriş yapar.
    await clearSession();
    return null;
  }
}

export async function saveSession(session: AppSession): Promise<void> {
  await secureStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export async function clearSession(): Promise<void> {
  try {
    await secureStorage.removeItem(SESSION_KEY);
  } catch {
    // Silinemezse de bellekteki oturum düşürülür; bir sonraki yazma üzerine yazar.
  }
}

/** Sunucu yanıtını cihazda saklanacak biçime çevir. */
export function sessionFromResponse(response: {
  user_id: string;
  email: string | null;
  access_token: string;
  refresh_token: string;
  expires_in: number;
}): AppSession {
  return {
    user: { id: response.user_id, email: response.email },
    access_token: response.access_token,
    refresh_token: response.refresh_token,
    expires_at: Date.now() + response.expires_in * 1000,
  };
}
