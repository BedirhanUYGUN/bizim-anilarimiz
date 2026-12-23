"""Access token üretimi ve istek başına kimlik çözümü."""

from __future__ import annotations

from datetime import timedelta

import jwt
import pytest
from fastapi import HTTPException

from app.core import security
from app.core.config import Settings
from app.services.auth import (
    JWT_ALGORITHM,
    JWT_AUDIENCE,
    JWT_ISSUER,
    create_access_token,
    decode_access_token,
    generate_opaque_token,
    hash_opaque_token,
    hash_password,
    normalize_email,
    tokens_match,
    utcnow,
    verify_password,
)

SECRET = "test-secret-" + "x" * 24
USER_ID = "11111111-1111-4111-8111-111111111111"


class _StubSettings:
    def __init__(self, *, jwt_secret: str = SECRET, dev_fallback: bool = False) -> None:
        self.jwt_secret = jwt_secret
        self.auth_dev_fallback_enabled = dev_fallback


class _StubStore:
    """Kimlik çözümünün okuduğu tek metot."""

    def __init__(self, **user) -> None:
        self.user = {"id": USER_ID, "disabled_at": None, "session_version": 0, **user}

    def get_user_by_id(self, user_id: str) -> dict | None:
        return self.user if user_id == self.user["id"] else None


@pytest.fixture
def stub_settings(monkeypatch: pytest.MonkeyPatch):
    def _apply(**kwargs) -> _StubSettings:
        settings = _StubSettings(**kwargs)
        monkeypatch.setattr(security, "get_settings", lambda: settings)
        return settings

    return _apply


# ---------------------------------------------------------------------------
# Parola
# ---------------------------------------------------------------------------


def test_password_roundtrip() -> None:
    stored = hash_password("cok-gizli-sifre")
    assert stored != "cok-gizli-sifre"
    assert verify_password("cok-gizli-sifre", stored)
    assert not verify_password("baska-sifre", stored)


def test_verify_password_handles_missing_hash() -> None:
    # Kullanıcı bulunamadığında da çağrılabilmeli ve False dönmeli.
    assert not verify_password("herhangi", None)
    assert not verify_password("herhangi", "bozuk-hash-degeri")


def test_password_longer_than_bcrypt_limit_is_rejected() -> None:
    with pytest.raises(HTTPException) as exc:
        hash_password("a" * 100)
    assert exc.value.status_code == 400


def test_bcrypt_hash_from_supabase_still_verifies() -> None:
    """Göç sonrası eski parolalar çalışmaya devam etmeli.

    Supabase Auth da bcrypt kullanıyordu; aşağıdaki özet `$2b$` biçiminde
    üretilmiş bir bcrypt hash'idir.
    """
    stored = hash_password("eski-supabase-sifresi")
    assert stored.startswith("$2b$")
    assert verify_password("eski-supabase-sifresi", stored)


# ---------------------------------------------------------------------------
# Opak token'lar
# ---------------------------------------------------------------------------


def test_opaque_tokens_are_unique_and_hashed() -> None:
    first, second = generate_opaque_token(), generate_opaque_token()
    assert first != second
    assert len(first) >= 32
    assert hash_opaque_token(first) != first
    assert tokens_match(first, hash_opaque_token(first))
    assert not tokens_match(first, hash_opaque_token(second))


# ---------------------------------------------------------------------------
# Access token
# ---------------------------------------------------------------------------


def test_access_token_roundtrip() -> None:
    token = create_access_token(USER_ID, secret=SECRET, ttl_minutes=30, email="a@b.com")
    payload = decode_access_token(token, secret=SECRET)
    assert payload["sub"] == USER_ID
    assert payload["email"] == "a@b.com"
    assert payload["aud"] == JWT_AUDIENCE
    assert payload["iss"] == JWT_ISSUER


def test_access_token_rejects_wrong_secret() -> None:
    token = create_access_token(USER_ID, secret=SECRET, ttl_minutes=30)
    with pytest.raises(HTTPException) as exc:
        decode_access_token(token, secret="baska-secret-" + "y" * 20)
    assert exc.value.status_code == 401


def test_expired_access_token_is_rejected() -> None:
    token = create_access_token(USER_ID, secret=SECRET, ttl_minutes=-1)
    with pytest.raises(HTTPException) as exc:
        decode_access_token(token, secret=SECRET)
    assert exc.value.status_code == 401
    assert "süresi doldu" in exc.value.detail


def test_alg_none_token_is_rejected() -> None:
    """İmzasız token kabul edilmemeli (algorithm confusion)."""
    forged = jwt.encode(
        {
            "sub": USER_ID,
            "iat": utcnow(),
            "exp": utcnow() + timedelta(minutes=5),
            "aud": JWT_AUDIENCE,
            "iss": JWT_ISSUER,
        },
        key="",
        algorithm="none",
    )
    with pytest.raises(HTTPException) as exc:
        decode_access_token(forged, secret=SECRET)
    assert exc.value.status_code == 401


def test_token_from_other_audience_is_rejected() -> None:
    foreign = jwt.encode(
        {
            "sub": USER_ID,
            "iat": utcnow(),
            "exp": utcnow() + timedelta(minutes=5),
            "aud": "baska-uygulama",
            "iss": JWT_ISSUER,
        },
        SECRET,
        algorithm=JWT_ALGORITHM,
    )
    with pytest.raises(HTTPException) as exc:
        decode_access_token(foreign, secret=SECRET)
    assert exc.value.status_code == 401


def test_token_missing_required_claim_is_rejected() -> None:
    incomplete = jwt.encode(
        {"exp": utcnow() + timedelta(minutes=5), "aud": JWT_AUDIENCE, "iss": JWT_ISSUER},
        SECRET,
        algorithm=JWT_ALGORITHM,
    )
    with pytest.raises(HTTPException) as exc:
        decode_access_token(incomplete, secret=SECRET)
    assert exc.value.status_code == 401


def test_missing_secret_is_server_error() -> None:
    with pytest.raises(HTTPException) as exc:
        create_access_token(USER_ID, secret="", ttl_minutes=30)
    assert exc.value.status_code == 500


# ---------------------------------------------------------------------------
# Bearer başlığı
# ---------------------------------------------------------------------------


def test_extract_bearer_token() -> None:
    assert security.extract_bearer_token("Bearer abc") == "abc"
    assert security.extract_bearer_token("bearer abc") == "abc"
    assert security.extract_bearer_token(None) is None


@pytest.mark.parametrize("header", ["abc", "Token abc", "Basic dXNlcjpwdw=="])
def test_non_bearer_authorization_is_rejected(header: str) -> None:
    with pytest.raises(HTTPException) as exc:
        security.extract_bearer_token(header)
    assert exc.value.status_code == 401


# ---------------------------------------------------------------------------
# resolve_current_user_id
# ---------------------------------------------------------------------------


def test_valid_token_resolves_user(stub_settings) -> None:
    stub_settings()
    token = create_access_token(USER_ID, secret=SECRET, ttl_minutes=30)
    assert security.resolve_current_user_id(f"Bearer {token}", None, _StubStore()) == USER_ID


@pytest.mark.parametrize(
    "user",
    [{"id": "baska-kullanici"}, {"disabled_at": utcnow()}, {"session_version": 1}],
    ids=["silinmis", "kapatilmis", "surumu-artmis"],
)
def test_token_of_unusable_account_is_rejected(stub_settings, user: dict) -> None:
    stub_settings()
    token = create_access_token(USER_ID, secret=SECRET, ttl_minutes=30)
    with pytest.raises(HTTPException) as exc:
        security.resolve_current_user_id(f"Bearer {token}", None, _StubStore(**user))
    assert exc.value.status_code == 401


def test_token_without_session_version_counts_as_zero(stub_settings) -> None:
    """Yayın anında elde olan token'larda `sv` yoktur; kimse düşmemeli."""
    stub_settings()
    legacy = decode_access_token(create_access_token(USER_ID, secret=SECRET, ttl_minutes=30), secret=SECRET)
    del legacy["sv"]
    header = f"Bearer {jwt.encode(legacy, SECRET, algorithm=JWT_ALGORITHM)}"
    assert security.resolve_current_user_id(header, None, _StubStore()) == USER_ID
    with pytest.raises(HTTPException) as exc:
        security.resolve_current_user_id(header, None, _StubStore(session_version=1))
    assert exc.value.status_code == 401


def test_token_wins_over_dev_header(stub_settings) -> None:
    stub_settings(dev_fallback=True)
    token = create_access_token(USER_ID, secret=SECRET, ttl_minutes=30)
    assert security.resolve_current_user_id(f"Bearer {token}", "sahte-kullanici", _StubStore()) == USER_ID


def test_missing_credentials_is_unauthorized(stub_settings) -> None:
    stub_settings()
    with pytest.raises(HTTPException) as exc:
        security.resolve_current_user_id(None, None, _StubStore())
    assert exc.value.status_code == 401


def test_dev_header_ignored_when_fallback_disabled(stub_settings) -> None:
    stub_settings(dev_fallback=False)
    with pytest.raises(HTTPException) as exc:
        security.resolve_current_user_id(None, USER_ID, _StubStore())
    assert exc.value.status_code == 401


def test_dev_header_accepted_when_fallback_enabled(stub_settings) -> None:
    stub_settings(dev_fallback=True, jwt_secret="")
    assert security.resolve_current_user_id(None, USER_ID, _StubStore()) == USER_ID


def test_invalid_token_rejected_even_with_dev_header(stub_settings) -> None:
    """JWT doğrulaması yapılandırılmışsa bozuk token dev başlığıyla kurtarılamaz."""
    stub_settings(dev_fallback=True)
    with pytest.raises(HTTPException) as exc:
        security.resolve_current_user_id("Bearer bozuk.token.degeri", USER_ID, _StubStore())
    assert exc.value.status_code == 401


def test_jwt_verification_configured_reflects_secret() -> None:
    assert security.jwt_verification_configured(_StubSettings())
    assert not security.jwt_verification_configured(_StubSettings(jwt_secret=""))


# ---------------------------------------------------------------------------
# E-posta normalizasyonu
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("  deniz@example.COM ", "deniz@example.com"),
        ("a@b.co", "a@b.co"),
    ],
)
def test_normalize_email(raw: str, expected: str) -> None:
    assert normalize_email(raw) == expected


def test_settings_default_jwt_secret_is_empty(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("JWT_SECRET", raising=False)
    monkeypatch.setenv("APP_ENV", "development")
    assert Settings().jwt_secret == ""
