"""E-posta gönderimi (Resend).

Yalnızca iki işlemsel e-posta var: hesap doğrulama ve şifre sıfırlama.
Gönderim yapılandırılmamışsa (dev ortamı) hata verilmez — bağlantı loglanır ve
akış devam eder; böylece yerelde e-posta sağlayıcısı olmadan da çalışılabilir.

Gönderim başarısızlığı çağıranı bloke etmez: kullanıcıya her durumda aynı yanıt
döner, aksi halde "bu e-posta kayıtlı mı" bilgisi sızardı.
"""

from __future__ import annotations

import logging

import httpx

logger = logging.getLogger(__name__)

_RESEND_ENDPOINT = "https://api.resend.com/emails"


class Mailer:
    def __init__(self, settings) -> None:
        self.settings = settings

    def _send(self, *, to: str, subject: str, html: str, text: str) -> bool:
        if not self.settings.mail_enabled:
            logger.warning(
                "mail_not_configured to=%s subject=%s — gonderim atlandi (icerik loglanmaz)",
                to,
                subject,
            )
            return False
        try:
            response = httpx.post(
                _RESEND_ENDPOINT,
                headers={
                    "Authorization": f"Bearer {self.settings.resend_api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "from": self.settings.mail_from,
                    "to": [to],
                    "subject": subject,
                    "html": html,
                    "text": text,
                },
                timeout=self.settings.mail_timeout_seconds,
            )
        except httpx.HTTPError as exc:
            logger.warning("mail_send_failed to=%s subject=%s error=%s", to, subject, exc)
            return False
        if not response.is_success:
            logger.warning(
                "mail_send_failed to=%s subject=%s status=%s body=%s",
                to,
                subject,
                response.status_code,
                response.text[:200],
            )
            return False
        logger.info("mail_sent to=%s subject=%s", to, subject)
        return True

    # -- işlemsel e-postalar --------------------------------------------------

    def send_email_verification(self, *, to: str, link: str) -> bool:
        return self._send(
            to=to,
            subject="Bizim Anılarımız — e-posta adresini doğrula",
            html=_layout(
                title="E-posta adresini doğrula",
                body="Hesabını kullanmaya başlamak için aşağıdaki bağlantıya dokun.",
                cta_label="Adresimi doğrula",
                cta_link=link,
                footer="Bu hesabı sen oluşturmadıysan bu e-postayı yok sayabilirsin.",
            ),
            text=f"E-posta adresini dogrulamak icin: {link}",
        )

    def send_password_reset(self, *, to: str, link: str) -> bool:
        return self._send(
            to=to,
            subject="Bizim Anılarımız — şifre sıfırlama",
            html=_layout(
                title="Şifreni sıfırla",
                body="Yeni bir şifre belirlemek için aşağıdaki bağlantıya dokun. "
                "Bağlantı kısa süre sonra geçersiz olur.",
                cta_label="Yeni şifre belirle",
                cta_link=link,
                footer="Şifre sıfırlama isteğini sen göndermediysen bu e-postayı yok sayabilirsin; şifren değişmez.",
            ),
            text=f"Sifreni sifirlamak icin: {link}",
        )


def _layout(*, title: str, body: str, cta_label: str, cta_link: str, footer: str) -> str:
    page_style = (
        "margin:0;background:#faf7f5;color:#241c22;"
        "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif"
    )
    button_style = (
        "display:inline-block;background:#c0455f;color:#fff;text-decoration:none;"
        "padding:12px 22px;border-radius:8px;font-weight:600"
    )
    parts = [
        "<!doctype html>",
        f'<html lang="tr"><body style="{page_style}">',
        '  <div style="max-width:520px;margin:0 auto;padding:32px 24px">',
        f'    <h1 style="font-size:20px;margin:0 0 16px">{title}</h1>',
        f'    <p style="font-size:15px;line-height:1.6;margin:0 0 24px">{body}</p>',
        f'    <a href="{cta_link}" style="{button_style}">{cta_label}</a>',
        '    <p style="font-size:13px;line-height:1.6;color:#6d6069;margin:28px 0 0">'
        f'{footer}</p>',
        '    <p style="font-size:12px;color:#6d6069;margin:16px 0 0;word-break:break-all">'
        f'{cta_link}</p>',
        "  </div>",
        "</body></html>",
    ]
    return chr(10).join(parts)
