"""Kimlik doğrulama akışlarının uçtan uca davranışı (InMemoryStore üzerinde)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.api.deps import get_data_store
from app.api.rate_limit import limiter
from app.api.routes.auth import get_mailer
from app.core.config import get_settings
from app.main import create_app
from app.services.store import InMemoryStore

EMAIL = "ayse@example.com"
PASSWORD = "cok-gizli-sifre"


class FakeMailer:
    """Gönderilen bağlantıları yakalar; ağa çıkmaz."""

    def __init__(self) -> None:
        self.verification_links: list[tuple[str, str]] = []
        self.reset_links: list[tuple[str, str]] = []

    def send_email_verification(self, *, to: str, link: str) -> bool:
        self.verification_links.append((to, link))
        return True

    def send_password_reset(self, *, to: str, link: str) -> bool:
        self.reset_links.append((to, link))
        return True


def _new_store() -> InMemoryStore:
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


@pytest.fixture(autouse=True)
def reset_rate_limiter() -> None:
    """slowapi deposu süreç genelinde paylaşılır; testler birbirini kilitlemesin."""
    limiter.reset()


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "false")
    monkeypatch.setenv("JWT_SECRET", "test-secret-" + "x" * 24)
    monkeypatch.setenv("STORAGE_SIGNING_SECRET", "storage-secret-" + "x" * 20)
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "false")
    monkeypatch.delenv("DATABASE_URL", raising=False)
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture
def mailer() -> FakeMailer:
    return FakeMailer()


@pytest.fixture
def store() -> InMemoryStore:
    return _new_store()


@pytest.fixture
def client(env, store: InMemoryStore, mailer: FakeMailer) -> TestClient:
    app = create_app()
    app.dependency_overrides[get_data_store] = lambda: store
    app.dependency_overrides[get_mailer] = lambda: mailer
    return TestClient(app)


def _register(client: TestClient, email: str = EMAIL, password: str = PASSWORD) -> dict:
    response = client.post(
        "/auth/register", json={"email": email, "password": password, "full_name": "Ayşe"}
    )
    assert response.status_code == 201, response.text
    return response.json()


# ---------------------------------------------------------------------------
# Kayıt
# ---------------------------------------------------------------------------


def test_register_returns_session_and_creates_profile(client: TestClient, store: InMemoryStore) -> None:
    body = _register(client)
    assert body["access_token"]
    assert body["refresh_token"]
    assert body["token_type"] == "bearer"
    assert body["auth_mode"] == "password"
    assert body["expires_in"] > 0
    assert body["profile_completed"] is True
    assert store.get_user_by_email(EMAIL) is not None
    assert store.profiles[body["user_id"]]["email"] == EMAIL


def test_password_is_never_stored_in_clear(client: TestClient, store: InMemoryStore) -> None:
    _register(client)
    user = store.get_user_by_email(EMAIL)
    assert user is not None
    assert PASSWORD not in user["password_hash"]
    assert user["password_hash"].startswith("$2")


def test_duplicate_registration_is_conflict(client: TestClient) -> None:
    _register(client)
    response = client.post("/auth/register", json={"email": EMAIL.upper(), "password": PASSWORD})
    assert response.status_code == 409


def test_short_password_is_rejected(client: TestClient) -> None:
    response = client.post("/auth/register", json={"email": EMAIL, "password": "kisa"})
    assert response.status_code == 422


def test_registration_sends_verification_when_required(
    monkeypatch: pytest.MonkeyPatch, store: InMemoryStore, mailer: FakeMailer
) -> None:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("JWT_SECRET", "test-secret-" + "x" * 24)
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "true")
    monkeypatch.delenv("DATABASE_URL", raising=False)
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_data_store] = lambda: store
    app.dependency_overrides[get_mailer] = lambda: mailer
    client = TestClient(app)
    try:
        _register(client)
        assert len(mailer.verification_links) == 1
        assert mailer.verification_links[0][0] == EMAIL
        assert "verify-email.html?token=" in mailer.verification_links[0][1]

        # Doğrulanmadan giriş yapılamaz.
        response = client.post("/auth/login", json={"email": EMAIL, "password": PASSWORD})
        assert response.status_code == 403
    finally:
        get_settings.cache_clear()


# ---------------------------------------------------------------------------
# Giriş
# ---------------------------------------------------------------------------


def test_login_with_correct_password(client: TestClient) -> None:
    _register(client)
    response = client.post("/auth/login", json={"email": EMAIL, "password": PASSWORD})
    assert response.status_code == 200
    assert response.json()["access_token"]


def test_login_is_case_insensitive_on_email(client: TestClient) -> None:
    _register(client)
    response = client.post("/auth/login", json={"email": "AYSE@Example.com", "password": PASSWORD})
    assert response.status_code == 200


def test_login_with_wrong_password_is_unauthorized(client: TestClient) -> None:
    _register(client)
    response = client.post("/auth/login", json={"email": EMAIL, "password": "yanlis-sifre"})
    assert response.status_code == 401


def test_login_for_unknown_email_gives_same_error(client: TestClient) -> None:
    """Kayıtlı olmayan adres, yanlış şifreyle aynı yanıtı almalı."""
    _register(client)
    unknown = client.post("/auth/login", json={"email": "yok@example.com", "password": PASSWORD})
    wrong = client.post("/auth/login", json={"email": EMAIL, "password": "yanlis-sifre"})
    assert unknown.status_code == wrong.status_code == 401
    assert unknown.json()["detail"] == wrong.json()["detail"]


def test_disabled_account_cannot_log_in(client: TestClient, store: InMemoryStore) -> None:
    body = _register(client)
    from app.services.auth import utcnow

    store.update_user(body["user_id"], {"disabled_at": utcnow()})
    response = client.post("/auth/login", json={"email": EMAIL, "password": PASSWORD})
    assert response.status_code == 403


# ---------------------------------------------------------------------------
# Token yenileme
# ---------------------------------------------------------------------------


def test_refresh_rotates_token(client: TestClient) -> None:
    body = _register(client)
    response = client.post("/auth/refresh", json={"refresh_token": body["refresh_token"]})
    assert response.status_code == 200
    rotated = response.json()
    assert rotated["refresh_token"] != body["refresh_token"]
    assert rotated["user_id"] == body["user_id"]


def test_reused_refresh_token_kills_all_sessions(client: TestClient) -> None:
    body = _register(client)
    first = client.post("/auth/refresh", json={"refresh_token": body["refresh_token"]})
    assert first.status_code == 200
    new_token = first.json()["refresh_token"]

    # Aynı (artık iptal edilmiş) token ikinci kez kullanılırsa sızıntı varsayılır.
    replay = client.post("/auth/refresh", json={"refresh_token": body["refresh_token"]})
    assert replay.status_code == 401

    # Sızıntı tespiti tüm oturumları kapatır: yenisi de artık çalışmaz.
    after = client.post("/auth/refresh", json={"refresh_token": new_token})
    assert after.status_code == 401


def test_unknown_refresh_token_is_unauthorized(client: TestClient) -> None:
    response = client.post("/auth/refresh", json={"refresh_token": "hic-verilmemis-token"})
    assert response.status_code == 401


def test_expired_refresh_token_is_rejected(client: TestClient, store: InMemoryStore) -> None:
    from datetime import timedelta

    from app.services.auth import utcnow

    body = _register(client)
    for record in store.refresh_tokens.values():
        record["expires_at"] = utcnow() - timedelta(seconds=1)
    response = client.post("/auth/refresh", json={"refresh_token": body["refresh_token"]})
    assert response.status_code == 401


# ---------------------------------------------------------------------------
# Çıkış
# ---------------------------------------------------------------------------


def test_logout_revokes_only_that_session(client: TestClient) -> None:
    first = _register(client)
    second = client.post("/auth/login", json={"email": EMAIL, "password": PASSWORD}).json()

    assert client.post("/auth/logout", json={"refresh_token": first["refresh_token"]}).status_code == 200
    assert client.post("/auth/refresh", json={"refresh_token": first["refresh_token"]}).status_code == 401
    assert client.post("/auth/refresh", json={"refresh_token": second["refresh_token"]}).status_code == 200


def test_logout_all_sessions(client: TestClient) -> None:
    first = _register(client)
    second = client.post("/auth/login", json={"email": EMAIL, "password": PASSWORD}).json()

    response = client.post(
        "/auth/logout", json={"refresh_token": first["refresh_token"], "all_sessions": True}
    )
    assert response.status_code == 200
    assert client.post("/auth/refresh", json={"refresh_token": second["refresh_token"]}).status_code == 401


# ---------------------------------------------------------------------------
# Şifre sıfırlama
# ---------------------------------------------------------------------------


def _token_from_link(link: str) -> str:
    return link.split("token=", 1)[1]


def test_password_reset_flow(client: TestClient, mailer: FakeMailer) -> None:
    session = _register(client)

    assert client.post("/auth/forgot-password", json={"email": EMAIL}).status_code == 200
    assert len(mailer.reset_links) == 1
    token = _token_from_link(mailer.reset_links[0][1])

    response = client.post("/auth/reset-password", json={"token": token, "password": "yeni-sifre-123"})
    assert response.status_code == 200

    assert client.post("/auth/login", json={"email": EMAIL, "password": PASSWORD}).status_code == 401
    assert client.post("/auth/login", json={"email": EMAIL, "password": "yeni-sifre-123"}).status_code == 200
    # Şifre değişimi eski oturumları kapatır.
    assert client.post("/auth/refresh", json={"refresh_token": session["refresh_token"]}).status_code == 401


def test_reset_token_is_single_use(client: TestClient, mailer: FakeMailer) -> None:
    _register(client)
    client.post("/auth/forgot-password", json={"email": EMAIL})
    token = _token_from_link(mailer.reset_links[0][1])

    assert client.post("/auth/reset-password", json={"token": token, "password": "yeni-sifre-123"}).status_code == 200
    second = client.post("/auth/reset-password", json={"token": token, "password": "baska-sifre-123"})
    assert second.status_code == 400


def test_forgot_password_for_unknown_email_looks_identical(
    client: TestClient, mailer: FakeMailer
) -> None:
    _register(client)
    known = client.post("/auth/forgot-password", json={"email": EMAIL})
    unknown = client.post("/auth/forgot-password", json={"email": "yok@example.com"})
    assert known.status_code == unknown.status_code == 200
    assert known.json() == unknown.json()
    # Yalnızca kayıtlı adrese e-posta gider.
    assert len(mailer.reset_links) == 1


def test_expired_reset_token_is_rejected(
    client: TestClient, mailer: FakeMailer, store: InMemoryStore
) -> None:
    from datetime import timedelta

    from app.services.auth import utcnow

    _register(client)
    client.post("/auth/forgot-password", json={"email": EMAIL})
    token = _token_from_link(mailer.reset_links[0][1])
    for record in store.email_tokens.values():
        record["expires_at"] = utcnow() - timedelta(seconds=1)

    response = client.post("/auth/reset-password", json={"token": token, "password": "yeni-sifre-123"})
    assert response.status_code == 400


# ---------------------------------------------------------------------------
# E-posta doğrulama ve şifre değiştirme
# ---------------------------------------------------------------------------


def test_verify_email_marks_user(client: TestClient, mailer: FakeMailer, store: InMemoryStore) -> None:
    body = _register(client)
    # Kayıt sırasında doğrulama zorunlu değildi; elle token üret.
    from datetime import timedelta

    from app.services.auth import generate_opaque_token, hash_opaque_token, utcnow

    raw = generate_opaque_token()
    store.create_email_token(body["user_id"], "verify_email", hash_opaque_token(raw), utcnow() + timedelta(hours=1))

    assert client.post("/auth/verify-email", json={"token": raw}).status_code == 200
    assert store.get_user_by_id(body["user_id"])["email_verified_at"] is not None


def test_change_password_requires_current_password(client: TestClient) -> None:
    body = _register(client)
    headers = {"Authorization": f"Bearer {body['access_token']}"}

    wrong = client.post(
        "/auth/change-password",
        json={"current_password": "yanlis", "new_password": "yeni-sifre-123"},
        headers=headers,
    )
    assert wrong.status_code == 400

    correct = client.post(
        "/auth/change-password",
        json={"current_password": PASSWORD, "new_password": "yeni-sifre-123"},
        headers=headers,
    )
    assert correct.status_code == 200
    assert client.post("/auth/login", json={"email": EMAIL, "password": "yeni-sifre-123"}).status_code == 200


def test_change_password_needs_authentication(client: TestClient) -> None:
    response = client.post(
        "/auth/change-password",
        json={"current_password": PASSWORD, "new_password": "yeni-sifre-123"},
    )
    assert response.status_code == 401


def test_session_endpoint_returns_info_without_tokens(client: TestClient, store: InMemoryStore) -> None:
    body = _register(client)
    refresh_tokens = len(store.refresh_tokens)
    response = client.get("/auth/session", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert response.status_code == 200
    assert response.json()["user_id"] == body["user_id"]
    assert set(response.json()) == {
        "user_id",
        "email",
        "profile_completed",
        "created_at",
        "auth_mode",
        "email_verified",
        "verification_required",
    }
    assert len(store.refresh_tokens) == refresh_tokens


def test_protected_endpoint_rejects_missing_token(client: TestClient) -> None:
    assert client.get("/me").status_code == 401


def test_protected_endpoint_accepts_access_token(client: TestClient) -> None:
    body = _register(client)
    response = client.get("/me", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert response.status_code == 200
    assert response.json()["email"] == EMAIL
