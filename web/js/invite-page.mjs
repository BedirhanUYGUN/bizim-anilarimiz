import { parseInvitationLocation, buildOpenAppLink } from "./invitation-links.mjs";

export function mountInvitationPage({ doc, href, now = Date.now, clipboard }) {
  const status = doc.getElementById("invite-status");
  const details = doc.getElementById("invite-details");
  const invitation = parseInvitationLocation(href, now());
  status.hidden = false;
  if (!invitation || invitation.status !== "valid") {
    status.textContent = invitation?.status === "expired"
      ? "Bu davetin süresi dolmuş. Gönderenden yeni bir davet iste."
      : "Davet bağlantısı eksik veya geçersiz. Gönderenden bağlantıyı yeniden iste.";
    return;
  }
  status.textContent = "Davet hazır. Uygulamada kendi hesabınla giriş yapıp Kodu Kullan diyerek kabul edebilirsin.";
  doc.getElementById("invite-code").textContent = invitation.code;
  doc.getElementById("open-app").href = buildOpenAppLink(invitation);
  doc.getElementById("open-app").textContent = invitation.app === "preview" ? "Test Sürümünü Aç" : "Uygulamayı Aç";
  doc.getElementById("test-build-note").hidden = invitation.app !== "preview";
  details.hidden = false;
  const copy = doc.getElementById("copy-code");
  copy.addEventListener("click", async () => {
    if (copy.disabled) return;
    copy.disabled = true;
    try {
      if (!clipboard?.writeText) throw new Error("Clipboard unavailable");
      await clipboard.writeText(invitation.code);
      status.textContent = "Davet kodu kopyalandı. Uygulamaya yapıştırıp açıkça kabul edebilirsin.";
    } catch {
      status.textContent = "Otomatik kopyalama kullanılamıyor. Görünen 10 karakterlik kodu seçip elle kopyalayabilirsin.";
    } finally { copy.disabled = false; }
  });
}
