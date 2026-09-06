"""Taşınan hesapların tek seferlik sahiplenilmesi.

Supabase'den gelen hesapların parola özetleri taşınamadı. Kullanıcı,
uygulamayı zaten kurduğu cihazda tanınıp bir kez yeni parola belirliyor.

Bu dosya asıl olarak akışın **kapalı** olduğu durumları sınar: yol yalnızca
gerçekten taşınmış bir hesap ve gerçekten o hesaba kayıtlı bir cihaz için
açılmalı, işi bitince kendiliğinden kapanmalı.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.api.deps import get_data_store
from app.api.rate_limit import limiter
from app.core.config import get_settings
from app.main import create_app
from app.services.auth import hash_password, utcnow
from app.services.store import InMemoryStore

DEVICE_TOKEN = "ExponentPushToken[abcdefghijklmnopqrst]"
MIGRATED_EMAIL = "elif@example.com"


@pytest.fixture(autouse=True)
def reset_rate_limiter() -> None:
    limiter.reset()


@pytest.fixture
def store() -> InMemoryStore:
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


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, store: InMemoryStore) -> TestClient:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "false")
    monkeypatch.setenv("JWT_SECRET", "test-secret-" + "x" * 24)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_data_store] = lambda: store
    yield TestClient(app)
    get_settings.cache_clear()


def _migrated_user(store: InMemoryStore, *, email: str = MIGRATED_EMAIL, device: str = DEVICE_TOKEN) -> str:
    """Göç betiğinin ürettiği duruma eşdeğer bir hesap kur."""
    user = store.create_user(email, hash_password("kimsenin-bilmedigi-sir"))
    user_id = str(user["id"])
    # Göç: parola kullanıcı tarafından belirlenmedi.
    store.update_user(user_id, {"password_set_at": None})
    store.ensure_profile(user_id, email, "Elif")
    store.register_device(user_id, {"token": device, "platform": "android"})
    return user_id


# ---------------------------------------------------------------------------
# Mutlu yol
# ---------------------------------------------------------------------------


def test_device_is_recognised_and_password_can_be_set(client: TestClient, store: InMemoryStore) -> None:
    user_id = _migrated_user(store)

    challenge = client.post("/auth/claim/device", json={"device_token": DEVICE_TOKEN})
    assert challenge.status_code == 200
    body = challenge.json()
    assert body["full_name"] == "Elif"
    assert body["claim_token"]
    # Tam adres ekrana basılmaz.
    assert body["masked_email"] != MIGRATED_EMAIL
    assert body["masked_email"].endswith("@example.com")
    assert "*" in body["masked_email"]

    done = client.post(
        "/auth/claim/complete",
        json={"claim_token": body["claim_token"], "password": "yeni-sifrem-1234"},
    )
    assert done.status_code == 200
    session = done.json()
    # Kullanıcı doğrudan içeride: ayrıca giriş yapması gerekmiyor.
    assert session["user_id"] == user_id
    assert session["access_token"] and session["refresh_token"]

    assert client.get("/me", headers={"Authorization": f"Bearer {session['access_token']}"}).status_code == 200
    # Yeni parola gerçekten işliyor.
    assert client.post("/auth/login", json={"email": MIGRATED_EMAIL, "password": "yeni-sifrem-1234"}).status_code == 200


def test_claim_marks_account_as_verified(client: TestClient, store: InMemoryStore) -> None:
    user_id = _migrated_user(store)
    token = client.post("/auth/claim/device", json={"device_token": DEVICE_TOKEN}).json()["claim_token"]
    client.post("/auth/claim/complete", json={"claim_token": token, "password": "yeni-sifrem-1234"})

    user = store.get_user_by_id(user_id)
    assert user["password_set_at"] is not None
    assert user["email_verified_at"] is not None


# ---------------------------------------------------------------------------
# Yolun kapalı olması gereken durumlar
# ---------------------------------------------------------------------------


def test_unknown_device_is_rejected(client: TestClient, store: InMemoryStore) -> None:
    _migrated_user(store)
    response = client.post(
        "/auth/claim/device", json={"device_token": "ExponentPushToken[zzzzzzzzzzzzzzzzzzzz]"}
    )
    assert response.status_code == 404


def test_normal_account_cannot_be_claimed(client: TestClient, store: InMemoryStore) -> None:
    """Sıradan bir kullanıcı, cihazı tanınsa bile sahiplenilemez.

    Aksi halde bu uç, kayıtlı bir cihazı olan herkes için parola sıfırlama
    yolu olurdu.
    """
    registered = client.post(
        "/auth/register", json={"email": "yeni@example.com", "password": "ilk-sifrem-1234"}
    ).json()
    client.post(
        "/devices",
        json={"token": DEVICE_TOKEN, "platform": "android"},
        headers={"Authorization": f"Bearer {registered['access_token']}"},
    )

    response = client.post("/auth/claim/device", json={"device_token": DEVICE_TOKEN})
    assert response.status_code == 404


def test_claim_is_single_use(client: TestClient, store: InMemoryStore) -> None:
    _migrated_user(store)
    token = client.post("/auth/claim/device", json={"device_token": DEVICE_TOKEN}).json()["claim_token"]

    first = client.post("/auth/claim/complete", json={"claim_token": token, "password": "yeni-sifrem-1234"})
    assert first.status_code == 200
    second = client.post("/auth/claim/complete", json={"claim_token": token, "password": "baska-sifre-1234"})
    assert second.status_code == 400


def test_flow_closes_after_first_claim(client: TestClient, store: InMemoryStore) -> None:
    """Sahiplenme bittikten sonra aynı cihazla yol tekrar açılmamalı."""
    _migrated_user(store)
    token = client.post("/auth/claim/device", json={"device_token": DEVICE_TOKEN}).json()["claim_token"]
    client.post("/auth/claim/complete", json={"claim_token": token, "password": "yeni-sifrem-1234"})

    assert client.post("/auth/claim/device", json={"device_token": DEVICE_TOKEN}).status_code == 404


def test_second_claim_token_cannot_overwrite_a_set_password(
    client: TestClient, store: InMemoryStore
) -> None:
    """İki jeton alınıp biri kullanıldıysa, diğeri artık işlemez."""
    _migrated_user(store)
    first = client.post("/auth/claim/device", json={"device_token": DEVICE_TOKEN}).json()["claim_token"]
    second = client.post("/auth/claim/device", json={"device_token": DEVICE_TOKEN}).json()["claim_token"]

    completed = client.post(
        "/auth/claim/complete", json={"claim_token": first, "password": "yeni-sifrem-1234"}
    )
    assert completed.status_code == 200
    conflict = client.post("/auth/claim/complete", json={"claim_token": second, "password": "kotu-niyet-1234"})
    assert conflict.status_code == 409
    # İlk belirlenen parola korunur.
    assert client.post("/auth/login", json={"email": MIGRATED_EMAIL, "password": "yeni-sifrem-1234"}).status_code == 200


def test_expired_claim_token_is_rejected(client: TestClient, store: InMemoryStore) -> None:
    from datetime import timedelta

    _migrated_user(store)
    token = client.post("/auth/claim/device", json={"device_token": DEVICE_TOKEN}).json()["claim_token"]
    for record in store.email_tokens.values():
        record["expires_at"] = utcnow() - timedelta(seconds=1)

    response = client.post("/auth/claim/complete", json={"claim_token": token, "password": "yeni-sifrem-1234"})
    assert response.status_code == 400


def test_reset_token_cannot_be_used_as_claim_token(client: TestClient, store: InMemoryStore) -> None:
    """Amaç ayrımı: şifre sıfırlama jetonu sahiplenme ucunda geçmez."""
    from datetime import timedelta

    from app.services.auth import generate_opaque_token, hash_opaque_token

    user_id = _migrated_user(store)
    raw = generate_opaque_token()
    store.create_email_token(user_id, "password_reset", hash_opaque_token(raw), utcnow() + timedelta(hours=1))

    response = client.post("/auth/claim/complete", json={"claim_token": raw, "password": "yeni-sifrem-1234"})
    assert response.status_code == 400


def test_short_password_is_rejected(client: TestClient, store: InMemoryStore) -> None:
    _migrated_user(store)
    token = client.post("/auth/claim/device", json={"device_token": DEVICE_TOKEN}).json()["claim_token"]
    assert client.post("/auth/claim/complete", json={"claim_token": token, "password": "kisa"}).status_code == 422


def test_disabled_account_cannot_be_claimed(client: TestClient, store: InMemoryStore) -> None:
    user_id = _migrated_user(store)
    store.update_user(user_id, {"disabled_at": utcnow()})
    assert client.post("/auth/claim/device", json={"device_token": DEVICE_TOKEN}).status_code == 403


def test_migrated_account_cannot_log_in_before_claiming(client: TestClient, store: InMemoryStore) -> None:
    """Taşınan hesabın eski şifresi çalışmaz; sahiplenme tek yoldur."""
    _migrated_user(store)
    response = client.post("/auth/login", json={"email": MIGRATED_EMAIL, "password": "eski-supabase-sifresi"})
    assert response.status_code == 401
