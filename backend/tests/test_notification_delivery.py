from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.api.deps import get_data_store
from app.core.config import get_settings
from app.main import create_app
from app.services.notifications import dispatch_pending_notifications
from app.services.store import InMemoryStore, utcnow

ALICE_ID = "11111111-1111-4111-8111-111111111111"
BOB_ID = "22222222-2222-4222-8222-222222222222"


class FakePushService:
    def __init__(self) -> None:
        self.calls: list[dict] = []

    def send(
        self,
        push_tokens: list[str],
        title: str,
        body: str,
        data: dict[str, str] | None = None,
    ) -> bool:
        self.calls.append(
            {
                "tokens": push_tokens,
                "title": title,
                "body": body,
                "data": data,
            }
        )
        return True


def build_store() -> InMemoryStore:
    return InMemoryStore(
        profiles={},
        devices={},
        invites={},
        couples={},
        memories={},
        bucket_items={},
        special_dates={},
        future_capsules={},
        notifications={},
    )


def bootstrap_couple(store: InMemoryStore) -> None:
    store.ensure_profile(ALICE_ID, "alice@example.com", "Alice")
    store.ensure_profile(BOB_ID, "bob@example.com", "Bob")
    invite = store.create_pair_invite(ALICE_ID, "bob@example.com")
    store.redeem_pair_invite(BOB_ID, invite["code"])
    store.register_device(
        BOB_ID,
        {"token": "ExponentPushToken[bob12345678901234567890]", "platform": "ios"},
    )


def make_client(store: InMemoryStore) -> TestClient:
    app = create_app()
    app.dependency_overrides[get_data_store] = lambda: store
    return TestClient(app)


def make_internal_client(
    store: InMemoryStore,
    monkeypatch,
    *,
    internal_job_token: str = "test-internal-token",
) -> TestClient:
    monkeypatch.setenv("INTERNAL_JOB_TOKEN", internal_job_token)
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_data_store] = lambda: store
    return TestClient(app)


def test_create_memory_sends_push_notification(monkeypatch) -> None:
    from app.services import notifications as notifications_module

    store = build_store()
    bootstrap_couple(store)
    fake_push = FakePushService()
    monkeypatch.setattr(notifications_module, "get_push_service", lambda: fake_push)
    client = make_client(store)

    response = client.post(
        "/memories",
        headers={"X-User-Id": ALICE_ID},
        json={"text": "Yeni anı", "media": []},
    )

    assert response.status_code == 200
    created = response.json()
    assert fake_push.calls == [
        {
            "tokens": ["ExponentPushToken[bob12345678901234567890]"],
            "title": "Yeni anı paylaşıldı",
            "body": "Alice yeni bir anı paylaştı.",
            "data": {"type": "memory_activity", "memory_id": created["id"]},
        }
    ]
    assert store.notifications
    assert next(iter(store.notifications.values()))[0]["delivered_at"] is not None


def test_create_bucket_item_sends_push_notification(monkeypatch) -> None:
    from app.services import notifications as notifications_module

    store = build_store()
    bootstrap_couple(store)
    fake_push = FakePushService()
    monkeypatch.setattr(notifications_module, "get_push_service", lambda: fake_push)
    client = make_client(store)

    response = client.post(
        "/bucket-list",
        headers={"X-User-Id": ALICE_ID},
        json={"type": "activity", "title": "Boğaz turu"},
    )

    assert response.status_code == 200
    assert fake_push.calls == [
        {
            "tokens": ["ExponentPushToken[bob12345678901234567890]"],
            "title": "Yeni hedef eklendi",
            "body": "Alice yeni bir hedef ekledi.",
            "data": {"type": "bucket_activity"},
        }
    ]
    assert next(iter(store.notifications.values()))[0]["delivered_at"] is not None


def test_create_future_capsule_sends_push_notification(monkeypatch) -> None:
    from app.services import notifications as notifications_module

    store = build_store()
    bootstrap_couple(store)
    fake_push = FakePushService()
    monkeypatch.setattr(notifications_module, "get_push_service", lambda: fake_push)
    client = make_client(store)
    open_at = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()

    response = client.post(
        "/future-capsules",
        headers={"X-User-Id": ALICE_ID},
        json={"title": "Geleceğe not", "payload": "Sana sürprizim var", "open_at": open_at},
    )

    assert response.status_code == 200
    assert fake_push.calls == [
        {
            "tokens": ["ExponentPushToken[bob12345678901234567890]"],
            "title": "Yeni zaman kapsülü",
            "body": "Alice yeni bir zaman kapsülü hazırladı.",
            "data": {"type": "capsule"},
        }
    ]
    assert next(iter(store.notifications.values()))[0]["delivered_at"] is not None


def test_dispatch_pending_notifications_sends_nostalgia(monkeypatch) -> None:
    from app.services import notifications as notifications_module

    store = build_store()
    bootstrap_couple(store)
    memory = store.create_memory(ALICE_ID, {"text": "Dün gibi", "media": []})
    store.notifications.clear()
    fake_push = FakePushService()
    monkeypatch.setattr(notifications_module, "get_push_service", lambda: fake_push)
    couple_id = store.get_active_couple_id(ALICE_ID)
    pending = {
        "id": "notif-1",
        "couple_id": couple_id,
        "recipient_profile_id": BOB_ID,
        "type": "nostalgia",
        "title": "Bir yıl önce bugün",
        "body": "Eski anını tekrar hatırla.",
        "related_memory_id": memory["id"],
        "created_at": utcnow(),
        "delivered_at": None,
    }
    store.notifications.setdefault(couple_id, []).append(pending)

    dispatched = dispatch_pending_notifications(store, limit=10)

    assert dispatched == 1
    assert fake_push.calls == [
        {
            "tokens": ["ExponentPushToken[bob12345678901234567890]"],
            "title": "Bir yıl önce bugün",
            "body": "Eski anını tekrar hatırla.",
            "data": {"type": "nostalgia", "memory_id": memory["id"]},
        }
    ]
    assert pending["delivered_at"] is not None


def test_dispatch_pending_notifications_sends_capsule_available(monkeypatch) -> None:
    from app.services import notifications as notifications_module

    store = build_store()
    bootstrap_couple(store)
    fake_push = FakePushService()
    monkeypatch.setattr(notifications_module, "get_push_service", lambda: fake_push)
    couple_id = store.get_active_couple_id(ALICE_ID)
    pending = {
        "id": "notif-2",
        "couple_id": couple_id,
        "recipient_profile_id": BOB_ID,
        "type": "capsule_available",
        "title": "Kapsül açılabilir hale geldi",
        "body": "Seni bekleyen bir zaman kapsülü var.",
        "created_at": utcnow(),
        "delivered_at": None,
    }
    store.notifications.setdefault(couple_id, []).append(pending)

    dispatched = dispatch_pending_notifications(store, limit=10)

    assert dispatched == 1
    assert fake_push.calls == [
        {
            "tokens": ["ExponentPushToken[bob12345678901234567890]"],
            "title": "Kapsül açılabilir hale geldi",
            "body": "Seni bekleyen bir zaman kapsülü var.",
            "data": {"type": "capsule_available"},
        }
    ]
    assert pending["delivered_at"] is not None


def test_internal_dispatch_endpoint_requires_token(monkeypatch) -> None:
    store = build_store()
    client = make_internal_client(store, monkeypatch)

    response = client.post("/internal/notifications/dispatch")

    assert response.status_code == 403
    assert response.json() == {"detail": "Internal job token is invalid."}
    get_settings.cache_clear()


def test_internal_dispatch_endpoint_sends_pending_notifications(monkeypatch) -> None:
    from app.services import notifications as notifications_module

    store = build_store()
    bootstrap_couple(store)
    fake_push = FakePushService()
    monkeypatch.setattr(notifications_module, "get_push_service", lambda: fake_push)
    couple_id = store.get_active_couple_id(ALICE_ID)
    pending = {
        "id": "notif-3",
        "couple_id": couple_id,
        "recipient_profile_id": BOB_ID,
        "type": "capsule_available",
        "title": "Kapsül açılabilir hale geldi",
        "body": "Seni bekleyen bir zaman kapsülü var.",
        "created_at": utcnow(),
        "delivered_at": None,
    }
    store.notifications.setdefault(couple_id, []).append(pending)
    client = make_internal_client(store, monkeypatch)

    response = client.post(
        "/internal/notifications/dispatch?limit=10",
        headers={"X-Internal-Job-Token": "test-internal-token"},
    )

    assert response.status_code == 200
    assert response.json() == {"dispatched": 1}
    assert fake_push.calls == [
        {
            "tokens": ["ExponentPushToken[bob12345678901234567890]"],
            "title": "Kapsül açılabilir hale geldi",
            "body": "Seni bekleyen bir zaman kapsülü var.",
            "data": {"type": "capsule_available"},
        }
    ]
    assert pending["delivered_at"] is not None
    get_settings.cache_clear()
