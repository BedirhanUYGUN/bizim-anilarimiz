from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.api.deps import get_data_store
from app.core.config import get_settings
from app.main import create_app
from app.services.notifications import dispatch_pending_notifications
from app.services.push import PushResult
from app.services.store import InMemoryStore, utcnow

ALICE_ID = "11111111-1111-4111-8111-111111111111"
BOB_ID = "22222222-2222-4222-8222-222222222222"


class FakePushService:
    def __init__(self) -> None:
        self.calls: list[dict] = []
        self.result: PushResult | None = None

    def send(
        self,
        push_tokens: list[str],
        title: str,
        body: str,
        data: dict[str, str] | None = None,
    ) -> PushResult:
        self.calls.append(
            {
                "tokens": push_tokens,
                "title": title,
                "body": body,
                "data": data,
            }
        )
        if self.result is not None:
            return self.result
        return PushResult(accepted=len(push_tokens))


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
    # Kontrat karar 2-3: kullanıcı yalnızca açılış GÜNÜNÜ seçer (date string).
    open_at = (date.today() + timedelta(days=2)).isoformat()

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


def _seed_pending(store: InMemoryStore, couple_id: str, notif_id: str = "notif-claim") -> dict:
    pending = {
        "id": notif_id,
        "couple_id": couple_id,
        "recipient_profile_id": BOB_ID,
        "type": "nostalgia",
        "title": "Bir yıl önce bugün",
        "body": "Eski anını hatırla.",
        "created_at": utcnow(),
        "delivered_at": None,
    }
    store.notifications.setdefault(couple_id, []).append(pending)
    return pending


def test_double_dispatch_sends_push_only_once(monkeypatch) -> None:
    """At-most-once (CLAIM-before-send): aynı bildirim iki kez dispatch edilirse
    yalnızca BİR push.send çağrısı olur; ikinci tur claim'i alamaz."""
    from app.services import notifications as notifications_module

    store = build_store()
    bootstrap_couple(store)
    store.notifications.clear()
    couple_id = store.get_active_couple_id(ALICE_ID)
    _seed_pending(store, couple_id)
    fake_push = FakePushService()
    monkeypatch.setattr(notifications_module, "get_push_service", lambda: fake_push)

    first = dispatch_pending_notifications(store, limit=10)
    # İkinci tur: bildirim artık claim'li (delivered_at set), list_pending boş.
    second = dispatch_pending_notifications(store, limit=10)

    assert first == 1
    assert second == 0
    assert len(fake_push.calls) == 1


def test_claim_blocks_resend_when_already_delivered(monkeypatch) -> None:
    """Bir bildirim zaten claim'liyse dispatch_push_notification gönderim
    yapmadan False döner (yarışan ikinci cron senaryosu)."""
    from app.services import notifications as notifications_module

    store = build_store()
    bootstrap_couple(store)
    store.notifications.clear()
    couple_id = store.get_active_couple_id(ALICE_ID)
    pending = _seed_pending(store, couple_id)
    # Önceden claim edilmiş gibi davran.
    store.claim_notification("notif-claim")
    fake_push = FakePushService()
    monkeypatch.setattr(notifications_module, "get_push_service", lambda: fake_push)

    sent = notifications_module.dispatch_push_notification(store, pending)

    assert sent is False
    assert fake_push.calls == []


def test_device_not_registered_removes_token_and_marks_delivered(monkeypatch) -> None:
    """Kalıcı hata (DeviceNotRegistered): token device_tokens'tan silinir ve
    bildirim delivered işaretlenir (sonsuz retry kesilir)."""
    from app.services import notifications as notifications_module
    from app.services.push import PushResult

    store = build_store()
    bootstrap_couple(store)
    store.notifications.clear()
    couple_id = store.get_active_couple_id(ALICE_ID)
    pending = _seed_pending(store, couple_id)
    bob_token = "ExponentPushToken[bob12345678901234567890]"
    assert store.get_user_push_tokens(BOB_ID) == [bob_token]

    fake_push = FakePushService()
    fake_push.result = PushResult(accepted=0, invalid_tokens=[bob_token], transient_error=False)
    monkeypatch.setattr(notifications_module, "get_push_service", lambda: fake_push)

    dispatched = dispatch_pending_notifications(store, limit=10)

    # Kalıcı hata → delivered (retry yok), token temizlendi.
    assert dispatched == 1
    assert pending["delivered_at"] is not None
    assert store.get_user_push_tokens(BOB_ID) == []
    assert len(fake_push.calls) == 1


def test_transient_error_rolls_back_claim(monkeypatch) -> None:
    """Geçici hata (5xx/timeout) + hiç kabul yok: claim geri alınır, bildirim
    pending'e döner; sonraki dispatch yeniden dener."""
    from app.services import notifications as notifications_module
    from app.services.push import PushResult

    store = build_store()
    bootstrap_couple(store)
    store.notifications.clear()
    couple_id = store.get_active_couple_id(ALICE_ID)
    pending = _seed_pending(store, couple_id)

    fake_push = FakePushService()
    fake_push.result = PushResult(accepted=0, transient_error=True)
    monkeypatch.setattr(notifications_module, "get_push_service", lambda: fake_push)

    dispatched = dispatch_pending_notifications(store, limit=10)

    assert dispatched == 0
    # Claim geri alındı — yeniden pending.
    assert pending["delivered_at"] is None

    # İkinci deneme başarılı olunca teslim edilmeli.
    fake_push.result = PushResult(accepted=1)
    dispatched_retry = dispatch_pending_notifications(store, limit=10)
    assert dispatched_retry == 1
    assert pending["delivered_at"] is not None


def test_dispatch_queries_tokens_once_per_recipient(monkeypatch) -> None:
    """N+1 önlemi: aynı recipient için birden çok pending bildirim olsa bile
    get_user_push_tokens recipient başına yalnızca bir kez çağrılır."""
    from app.services import notifications as notifications_module

    store = build_store()
    bootstrap_couple(store)
    store.notifications.clear()
    couple_id = store.get_active_couple_id(ALICE_ID)
    _seed_pending(store, couple_id, "notif-a")
    _seed_pending(store, couple_id, "notif-b")
    _seed_pending(store, couple_id, "notif-c")

    fake_push = FakePushService()
    monkeypatch.setattr(notifications_module, "get_push_service", lambda: fake_push)

    calls: list[str] = []
    original = store.get_user_push_tokens

    def counting_tokens(user_id: str) -> list[str]:
        calls.append(user_id)
        return original(user_id)

    monkeypatch.setattr(store, "get_user_push_tokens", counting_tokens)

    dispatched = dispatch_pending_notifications(store, limit=10)

    assert dispatched == 3
    # 3 bildirim, tek recipient → tek token sorgusu.
    assert calls == [BOB_ID]
    assert len(fake_push.calls) == 3
