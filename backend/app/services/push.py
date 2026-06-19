from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any

import httpx

logger = logging.getLogger(__name__)

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"

# Expo ticket `details.error` kodlarından KALICI olanlar: bu token'lar bir daha
# asla teslim alamaz; tekrar denemek anlamsız ve kotayı boşa harcar. Token
# device_tokens'tan silinir, bildirim "delivered" sayılır (sonsuz retry kesilir).
# Geçici hatalar (MessageRateExceeded, 5xx, timeout) bu sete dahil DEĞİL — retry'e
# bırakılır.
PERMANENT_TOKEN_ERRORS = frozenset(
    {
        "DeviceNotRegistered",
        "InvalidCredentials",
        "MismatchSenderId",
    }
)


@dataclass
class PushResult:
    """`PushService.send` yapısal sonucu.

    - `accepted`: Expo'nun kabul ettiği (status == "ok") ticket sayısı.
    - `invalid_tokens`: kalıcı hata (DeviceNotRegistered vb.) nedeniyle SİLİNMESİ
      gereken push token'ları. Caller bunları store'dan kaldırır.
    - `transient_error`: ağ/timeout/5xx veya geçici ticket hatası yaşandı mı.
      True ise bildirim "delivered" işaretlenmemeli; sonraki dispatch'e kalır.
    """

    accepted: int = 0
    invalid_tokens: list[str] = field(default_factory=list)
    transient_error: bool = False

    @property
    def delivered(self) -> bool:
        """Bildirim teslim edilmiş sayılır mı.

        En az bir token kabul edildiyse VEYA tüm hatalar kalıcıysa (geçici hata
        yok) → True. Geçici hata yaşandıysa ve hiçbir token kabul edilmediyse →
        False (retry'e bırak).
        """
        if self.transient_error:
            return self.accepted > 0
        return True


class PushService:
    def __init__(self) -> None:
        self.client = httpx.Client(timeout=10)

    def send(
        self,
        push_tokens: list[str],
        title: str,
        body: str,
        data: dict[str, Any] | None = None,
    ) -> PushResult:
        if not push_tokens:
            return PushResult()
        messages = [
            {
                "to": token,
                "title": title,
                "body": body,
                "sound": "default",
                **({"data": data} if data else {}),
            }
            for token in push_tokens
        ]
        try:
            response = self.client.post(EXPO_PUSH_URL, json=messages)
        except Exception:
            logger.exception("Failed to send push notifications")
            return PushResult(transient_error=True)

        if not response.is_success:
            logger.warning("Expo Push API error: %s", response.text)
            # 5xx/4xx batch hatası geçici sayılır — bildirim retry'e bırakılır.
            return PushResult(transient_error=True)

        try:
            payload = response.json()
        except ValueError:
            logger.warning("Expo Push API returned non-JSON body: %s", response.text)
            return PushResult(transient_error=True)

        tickets = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(tickets, list):
            # Beklenmeyen gövde — güvenli tarafta kal, geçici say.
            logger.warning("Expo Push API returned unexpected body: %s", payload)
            return PushResult(transient_error=True)

        result = PushResult()
        for index, ticket in enumerate(tickets):
            if not isinstance(ticket, dict):
                continue
            if ticket.get("status") == "ok":
                result.accepted += 1
                continue
            # status == "error": ticket başına hata. details.error koduna göre
            # kalıcı/geçici ayrımı yapılır.
            details = ticket.get("details") or {}
            error_code = details.get("error") if isinstance(details, dict) else None
            token = push_tokens[index] if index < len(push_tokens) else None
            if error_code in PERMANENT_TOKEN_ERRORS:
                logger.info("Removing invalid push token (%s): %s", error_code, token)
                if token:
                    result.invalid_tokens.append(token)
            else:
                logger.warning(
                    "Transient Expo push error for token %s: %s", token, ticket.get("message")
                )
                result.transient_error = True
        return result


_push_service: PushService | None = None


def get_push_service() -> PushService:
    global _push_service
    if _push_service is None:
        _push_service = PushService()
    return _push_service
