from __future__ import annotations

import logging
from typing import Any

import httpx

logger = logging.getLogger(__name__)

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"


class PushService:
    def __init__(self) -> None:
        self.client = httpx.Client(timeout=10)

    def send(
        self,
        push_tokens: list[str],
        title: str,
        body: str,
        data: dict[str, Any] | None = None,
    ) -> bool:
        if not push_tokens:
            return False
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
            if not response.is_success:
                logger.warning("Expo Push API error: %s", response.text)
                return False
            return True
        except Exception:
            logger.exception("Failed to send push notifications")
            return False


_push_service: PushService | None = None


def get_push_service() -> PushService:
    global _push_service
    if _push_service is None:
        _push_service = PushService()
    return _push_service
