// S-019: Satir ici script yerine dis kaynak — CSP 'unsafe-inline' gerekmiyor.
//
// Ana sayfaya token'li bir baglantiyla gelinirse (bazi e-posta istemcileri
// yonlendirmede yolu kaybediyor) kullanici sifre sifirlama sayfasina tasinir.
import { hasAuthCallback } from "./auth-callback-utils.mjs";

if (hasAuthCallback(window.location.search, window.location.hash)) {
  const suffix = `${window.location.search || ""}${window.location.hash || ""}`;
  window.location.replace(`/reset-password.html${suffix}`);
}
