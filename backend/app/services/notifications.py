from __future__ import annotations

from typing import Any, Mapping

from app.services.push import get_push_service
from app.services.store import StoreProtocol


def build_push_data(notification: Mapping[str, Any] | None) -> dict[str, str] | None:
    if not notification:
        return None
    notification_type = notification.get("type")
    if not notification_type:
        return None
    data = {"type": str(notification_type)}
    related_memory_id = notification.get("related_memory_id")
    if related_memory_id:
        data["memory_id"] = str(related_memory_id)
    return data


def _apply_push_result(store: StoreProtocol, result: Any) -> None:
    """Push sonucundaki geçersiz token'ları store'dan temizle (at-most-once
    hygiene). DeviceNotRegistered vb. kalıcı hatalar bir daha denenmez."""
    for token in getattr(result, "invalid_tokens", []) or []:
        store.remove_push_token(str(token))


def dispatch_push_notification(
    store: StoreProtocol,
    notification: Mapping[str, Any] | None,
    *,
    tokens: list[str] | None = None,
) -> bool:
    """Tek bir bildirimi push olarak gönderir — CLAIM-before-send (at-most-once).

    Akış: ÖNCE bildirimi atomik olarak "claim" et (yalnızca hâlâ pending ise
    delivered_at set edilir). Claim başarısızsa (başka dispatch zaten aldıysa)
    hiç gönderme — çift push engellenir. Claim başarılıysa gönder; gönderimde
    kalıcı hata varsa token temizlenir ama bildirim delivered kalır (sonsuz
    retry kesilir). Geçici hatada (5xx/timeout) claim geri alınır ki sonraki
    cron yeniden denesin.
    """
    if not notification:
        return False
    recipient_id = notification.get("recipient_profile_id")
    if not recipient_id:
        return False
    notification_id = notification.get("id")
    if not notification_id:
        return False

    # N+1 önlemi: dispatch_pending_notifications recipient başına token'ları bir
    # kez çeker ve buraya geçirir. Tekil çağrılarda (test/legacy) None gelir →
    # store'dan çekilir.
    if tokens is None:
        tokens = store.get_user_push_tokens(str(recipient_id))
    if not tokens:
        return False

    # CLAIM: yalnızca hâlâ pending ise işaretle. False dönerse başka bir dispatch
    # zaten aldı — gönderme.
    if not store.claim_notification(str(notification_id)):
        return False

    result = get_push_service().send(
        tokens,
        str(notification["title"]),
        str(notification["body"]),
        build_push_data(notification),
    )
    _apply_push_result(store, result)

    if not result.delivered:
        # Geçici hata + hiç kabul yok: claim'i geri al, sonraki cron yeniden dener.
        store.unmark_notification_delivered(str(notification_id))
        return False
    return True


def dispatch_pending_notifications(store: StoreProtocol, limit: int = 50) -> int:
    delivered = 0
    # N+1 önlemi: aynı recipient'in token'ları tek dispatch turunda yeniden
    # sorgulanmaz; recipient başına bir kez çekilip cache'lenir.
    token_cache: dict[str, list[str]] = {}
    for notification in store.list_pending_notifications(limit=limit):
        recipient_id = notification.get("recipient_profile_id")
        if not recipient_id:
            continue
        recipient_key = str(recipient_id)
        if recipient_key not in token_cache:
            token_cache[recipient_key] = store.get_user_push_tokens(recipient_key)
        if dispatch_push_notification(
            store, notification, tokens=token_cache[recipient_key]
        ):
            delivered += 1
    return delivered
