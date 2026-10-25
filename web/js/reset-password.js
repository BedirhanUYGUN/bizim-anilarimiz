/**
 * reset-password.js
 *
 * E-postadaki sifirlama baglantisiyla gelen kullanicinin yeni sifresini alir
 * ve API'ye gonderir. Sayfa disaridan hicbir kutuphane yuklemez.
 */

import { API_BASE_URL, APP_DEEP_LINK } from "./api-config.js";
import { parseAuthCallback } from "./auth-callback-utils.mjs";
import { newPasswordError } from "./password-policy.mjs";

const form = document.getElementById("reset-form");
const newPasswordInput = document.getElementById("new-password");
const confirmPasswordInput = document.getElementById("confirm-password");
const submitBtn = document.getElementById("submit-btn");
const statusEl = document.getElementById("status");
const openAppLink = document.getElementById("open-app");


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
  // Sayfa devam edemiyorsa (token yok / süresi dolmuş) kullanılır. setLoading'den
  // ayrı: ekran okuyucuya "yükleniyor" demeyelim, hiçbir şey olmuyor.
  submitBtn.disabled = true;
  submitBtn.removeAttribute("aria-busy");
  newPasswordInput.disabled = true;
  confirmPasswordInput.disabled = true;
}

const { token } = parseAuthCallback(window.location.search, window.location.hash);

if (!token) {
  disableForm();
  showStatus(
    "Bu sayfaya e-postandaki şifre sıfırlama bağlantısıyla gelmen gerekiyor. " +
      "Bağlantı eksik ya da bozuk görünüyor.",
    "error",
  );
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearStatus();

  if (!token) return;

  const password = newPasswordInput.value;
  const confirmPassword = confirmPasswordInput.value;

  const passwordError = newPasswordError(password);
  if (passwordError) {
    showStatus(passwordError, "error");
    return;
  }
  if (password !== confirmPassword) {
    showStatus("Şifreler eşleşmiyor.", "error");
    return;
  }

  setLoading(true);
  try {
    const response = await fetch(`${API_BASE_URL}/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password }),
    });

    if (!response.ok) {
      let detail = "Şifre güncellenemedi. Bağlantı geçersiz ya da süresi dolmuş olabilir.";
      try {
        const body = await response.json();
        if (typeof body?.detail === "string") detail = body.detail;
      } catch {
        // Yanıt JSON değilse varsayılan mesaj kalır.
      }
      showStatus(detail, "error");
      setLoading(false);
      return;
    }

    disableForm();
    showStatus("Şifren güncellendi. Yeni şifrenle giriş yapabilirsin.", "success");
    openAppLink.href = APP_DEEP_LINK;
    openAppLink.style.display = "";
  } catch {
    showStatus("Sunucuya ulaşılamadı. İnternet bağlantını kontrol edip tekrar dene.", "error");
    setLoading(false);
  }
});
