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


def dispatch_push_notification(store: StoreProtocol, notification: Mapping[str, Any] | None) -> bool:
    if not notification:
        return False
    recipient_id = notification.get("recipient_profile_id")
    if not recipient_id:
        return False
    tokens = store.get_user_push_tokens(str(recipient_id))
    if not tokens:
        return False
    sent = get_push_service().send(
        tokens,
        str(notification["title"]),
        str(notification["body"]),
        build_push_data(notification),
    )
    if sent and notification.get("id"):
        store.mark_notification_delivered(str(notification["id"]))
    return sent


def dispatch_pending_notifications(store: StoreProtocol, limit: int = 50) -> int:
    delivered = 0
    for notification in store.list_pending_notifications(limit=limit):
        if dispatch_push_notification(store, notification):
            delivered += 1
    return delivered
