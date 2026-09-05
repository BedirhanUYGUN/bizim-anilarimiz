/**
 * verify-email.js
 *
 * E-postadaki dogrulama baglantisiyla gelen token'i API'ye gonderir ve sonucu
 * gosterir. Basarili olursa uygulamayi acma baglantisi belirir.
 */

import { API_BASE_URL, APP_DEEP_LINK } from "./api-config.js";
import { parseAuthCallback } from "./auth-callback-utils.mjs";

const statusEl = document.getElementById("status");
const openAppLink = document.getElementById("open-app");

function showStatus(message, kind = "info") {
  statusEl.textContent = message;
  statusEl.setAttribute("data-kind", kind);
  statusEl.removeAttribute("hidden");
}

const { token } = parseAuthCallback(window.location.search, window.location.hash);

if (!token) {
  showStatus(
    "Bu sayfaya e-postandaki doğrulama bağlantısıyla gelmen gerekiyor. " +
      "Bağlantı eksik ya da bozuk görünüyor.",
    "error",
  );
} else {
  showStatus("Bağlantı kontrol ediliyor…");
  fetch(`${API_BASE_URL}/auth/verify-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  })
    .then(async (response) => {
      if (!response.ok) {
        let detail = "Bağlantı geçersiz ya da süresi dolmuş.";
        try {
          const body = await response.json();
          if (typeof body?.detail === "string") detail = body.detail;
        } catch {
          // Yanıt JSON değilse varsayılan mesaj kalır.
        }
        showStatus(detail, "error");
        return;
      }
      showStatus("E-posta adresin doğrulandı. Artık giriş yapabilirsin.", "success");
      openAppLink.href = APP_DEEP_LINK;
      openAppLink.style.display = "";
    })
    .catch(() => {
      showStatus("Sunucuya ulaşılamadı. İnternet bağlantını kontrol edip tekrar dene.", "error");
    });
}
