/**
 * Handles Supabase email confirmation callbacks.
 * Password recovery callbacks belong to /reset-password.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase-config.js";
import { parseAuthCallback } from "./auth-callback-utils.mjs";

const statusEl = document.getElementById("status");
const openAppLink = document.getElementById("open-app");
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

function showStatus(message, kind = "info") {
  statusEl.textContent = message;
  statusEl.setAttribute("data-kind", kind);
  statusEl.removeAttribute("hidden");
}

function clearSensitiveURL() {
  if (window.history && window.history.replaceState) {
    window.history.replaceState(null, "", window.location.pathname);
  }
}

async function init() {
  const parsed = parseAuthCallback(window.location.search, window.location.hash);

  if (parsed.type === "recovery") {
    window.location.replace(`/reset-password${window.location.search}${window.location.hash}`);
    return;
  }

  if (parsed.error || parsed.errorCode || parsed.errorDescription) {
    showStatus(
      parsed.errorDescription || parsed.error || "Email doğrulama bağlantısı geçersiz veya süresi dolmuş.",
      "error",
    );
    return;
  }

  if (!parsed.code && (!parsed.accessToken || !parsed.refreshToken)) {
    showStatus("Geçersiz veya süresi dolmuş email doğrulama bağlantısı.", "error");
    return;
  }

  let authError = null;
  if (parsed.accessToken && parsed.refreshToken) {
    const { error } = await supabase.auth.setSession({
      access_token: parsed.accessToken,
      refresh_token: parsed.refreshToken,
    });
    authError = error;
  } else if (parsed.code) {
    const { error } = await supabase.auth.exchangeCodeForSession(parsed.code);
    authError = error;
  }

  if (authError) {
    showStatus(
      "Email doğrulanamadı: " + authError.message + ". Lütfen yeni bir doğrulama bağlantısı isteyin.",
      "error",
    );
    return;
  }

  clearSensitiveURL();
  await supabase.auth.signOut();
  showStatus("Email adresiniz doğrulandı. Artık uygulamada giriş yapabilirsiniz.", "success");
  openAppLink.style.display = "";
}

init();
