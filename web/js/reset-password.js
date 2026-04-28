/**
 * reset-password.js
 * Handles Supabase password reset flow for the web auth callback page.
 * Loaded as an ES module — requires a browser with ESM + fetch support.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY, APP_DEEP_LINK } from "./supabase-config.js";

// ── DOM refs ────────────────────────────────────────────────────────────────
const form = document.getElementById("reset-form");
const newPasswordInput = document.getElementById("new-password");
const confirmPasswordInput = document.getElementById("confirm-password");
const submitBtn = document.getElementById("submit-btn");
const statusEl = document.getElementById("status");
const openAppLink = document.getElementById("open-app");

// ── Supabase client ──────────────────────────────────────────────────────────
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ── Status helpers ───────────────────────────────────────────────────────────
function showStatus(message, kind = "info") {
  statusEl.textContent = message;
  statusEl.setAttribute("data-kind", kind);
  statusEl.removeAttribute("hidden");
}

function clearStatus() {
  statusEl.setAttribute("hidden", "");
  statusEl.removeAttribute("data-kind");
  statusEl.textContent = "";
}

function setLoading(isLoading) {
  submitBtn.disabled = isLoading;
  submitBtn.setAttribute("aria-busy", isLoading ? "true" : "false");
  submitBtn.textContent = isLoading ? "Güncelleniyor…" : "Şifreyi Güncelle";
}

function disableForm() {
  // Used when the page cannot proceed (invalid/expired token, no session).
  // Distinct from setLoading() so we don't lie to screen readers (aria-busy)
  // or show a misleading "Güncelleniyor…" label while nothing is happening.
  submitBtn.disabled = true;
  submitBtn.removeAttribute("aria-busy");
  newPasswordInput.disabled = true;
  confirmPasswordInput.disabled = true;
}

// ── Parse fragment tokens ───────────────────────────────────────────────────
function parseTokensFromURL() {
  // Supabase sends tokens in the URL fragment: #access_token=...&refresh_token=...&type=recovery
  const fragment = window.location.hash.slice(1); // remove leading '#'
  const params = new URLSearchParams(fragment);

  return {
    accessToken: params.get("access_token"),
    refreshToken: params.get("refresh_token"),
    type: params.get("type"),
  };
}

// ── Init: establish session from URL tokens ──────────────────────────────────
async function init() {
  const { accessToken, refreshToken, type } = parseTokensFromURL();

  if (!accessToken || !refreshToken) {
    showStatus(
      "Geçersiz veya süresi dolmuş şifre sıfırlama bağlantısı. Lütfen yeni bir şifre sıfırlama isteği gönderin.",
      "error"
    );
    disableForm();
    return;
  }

  if (type !== "recovery") {
    showStatus(
      "Bu sayfa yalnızca şifre sıfırlama bağlantıları için geçerlidir.",
      "error"
    );
    disableForm();
    return;
  }

  // Establish the session so updateUser() works
  const { error: sessionError } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });

  if (sessionError) {
    showStatus(
      "Oturum başlatılamadı: " + sessionError.message + ". Lütfen yeni bir şifre sıfırlama isteği gönderin.",
      "error"
    );
    disableForm();
    return;
  }

  // Session is valid — clear hash to avoid token leaks in browser history
  if (window.history && window.history.replaceState) {
    window.history.replaceState(null, "", window.location.pathname);
  }
}

// ── Form submit ──────────────────────────────────────────────────────────────
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearStatus();

  const newPassword = newPasswordInput.value;
  const confirmPassword = confirmPasswordInput.value;

  // Client-side validation
  if (newPassword.length < 6) {
    showStatus("Şifre en az 6 karakter olmalıdır.", "error");
    newPasswordInput.focus();
    return;
  }

  if (newPassword !== confirmPassword) {
    showStatus("Şifreler eşleşmiyor. Lütfen her iki alanı da kontrol edin.", "error");
    confirmPasswordInput.focus();
    return;
  }

  setLoading(true);

  // Update password via Supabase Auth
  const { error: updateError } = await supabase.auth.updateUser({
    password: newPassword,
  });

  if (updateError) {
    showStatus("Şifre güncellenemedi: " + updateError.message, "error");
    setLoading(false);
    return;
  }

  // Sign out after password update so a fresh login is required in the app
  await supabase.auth.signOut();

  // Success state
  setLoading(true); // keep button disabled after success
  form.style.display = "none";
  showStatus(
    "Şifreniz başarıyla güncellendi! Artık yeni şifrenizle uygulamaya giriş yapabilirsiniz.",
    "success"
  );

  // Show deep link to open the app
  openAppLink.style.display = "";
});

// ── Bootstrap ───────────────────────────────────────────────────────────────
init();
