from __future__ import annotations

import base64
import json
import time
from collections.abc import Iterator

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import HTTPException
from jwt import PyJWKClient
from jwt.algorithms import ECAlgorithm
from jwt.exceptions import PyJWKClientError

from app.core import config, security
from app.core.security import (
    expected_jwt_issuer,
    jwt_verification_configured,
    resolve_current_user_id,
    verify_jwt,
    verify_supabase_jwt,
)

_SECRET = "test-secret-with-enough-length-for-hs256-algorithm"
_PROJECT_URL = "https://example.supabase.co"
_PROJECT_ISSUER = "https://example.supabase.co/auth/v1"
_ES256_KID = "test-es256-kid"


@pytest.fixture(autouse=True)
def _clear_caches() -> Iterator[None]:
    """Settings ve JWKS client cache'lerini her testin öncesinde ve sonrasında temizle.

    Temizlik test gövdesinde yapılırsa ortada patlayan bir assertion kirli
    cache'i sonraki testlere sızdırır; teardown (yield sonrası) bunu garantiler.
    """
    config.get_settings.cache_clear()
    security._get_jwk_client.cache_clear()
    yield
    config.get_settings.cache_clear()
    security._get_jwk_client.cache_clear()


def _make_token(
    *,
    sub: str = "11111111-1111-1111-1111-111111111111",
    exp_offset: int = 3600,
    audience: str | None = "authenticated",
    issuer: str | None = None,
) -> str:
    payload: dict[str, object] = {"sub": sub, "exp": int(time.time()) + exp_offset}
    if audience is not None:
        payload["aud"] = audience
    if issuer is not None:
        payload["iss"] = issuer
    return jwt.encode(payload, _SECRET, algorithm="HS256")


def test_verify_jwt_decodes_valid_token() -> None:
    token = _make_token()
    payload = verify_jwt(token, _SECRET)
    assert payload["sub"] == "11111111-1111-1111-1111-111111111111"


def test_verify_jwt_rejects_expired_token() -> None:
    token = _make_token(exp_offset=-10)
    with pytest.raises(HTTPException) as exc:
        verify_jwt(token, _SECRET)
    assert exc.value.status_code == 401
    assert "süresi doldu" in exc.value.detail


def test_verify_jwt_rejects_wrong_secret() -> None:
    token = _make_token()
    with pytest.raises(HTTPException) as exc:
        verify_jwt(token, "different-secret-with-enough-length-for-hs256-test")
    assert exc.value.status_code == 401
    assert "Geçersiz" in exc.value.detail


def test_verify_jwt_rejects_unsigned_token() -> None:
    # algorithm=none ile imzasız token üretip HS256 sözleşmesini reddettiğimizi doğrula.
    token = jwt.encode({"sub": "x", "exp": int(time.time()) + 60}, "", algorithm="none")
    with pytest.raises(HTTPException) as exc:
        verify_jwt(token, _SECRET)
    assert exc.value.status_code == 401


def test_verify_jwt_requires_secret() -> None:
    with pytest.raises(HTTPException) as exc:
        verify_jwt("ignored", "")
    assert exc.value.status_code == 500


def test_verify_jwt_accepts_correct_issuer() -> None:
    token = _make_token(issuer=_PROJECT_ISSUER)
    payload = verify_jwt(token, _SECRET, issuer=_PROJECT_ISSUER)
    assert payload["sub"] == "11111111-1111-1111-1111-111111111111"
    assert payload["iss"] == _PROJECT_ISSUER


def test_verify_jwt_rejects_wrong_issuer() -> None:
    """Yanlış issuer ile imzalı token (örn. başka Supabase projesi) reddedilmeli."""
    token = _make_token(issuer="https://attacker.supabase.co/auth/v1")
    with pytest.raises(HTTPException) as exc:
        verify_jwt(token, _SECRET, issuer=_PROJECT_ISSUER)
    assert exc.value.status_code == 401
    assert "Geçersiz" in exc.value.detail


def test_verify_jwt_rejects_missing_issuer_when_required() -> None:
    """`issuer` parametresi verildiğinde `iss` claim'i zorunlu olmalı."""
    token = _make_token(issuer=None)
    with pytest.raises(HTTPException) as exc:
        verify_jwt(token, _SECRET, issuer=_PROJECT_ISSUER)
    assert exc.value.status_code == 401


def test_verify_jwt_skips_issuer_when_not_provided() -> None:
    """Geriye dönük uyumluluk: issuer verilmezse `iss` opsiyonel kalır."""
    token = _make_token(issuer=None)
    payload = verify_jwt(token, _SECRET)
    assert payload["sub"] == "11111111-1111-1111-1111-111111111111"


def test_expected_jwt_issuer_strips_trailing_slash() -> None:
    class _S:
        supabase_url = "https://example.supabase.co/"

    assert expected_jwt_issuer(_S()) == "https://example.supabase.co/auth/v1"


def test_expected_jwt_issuer_returns_none_when_url_missing() -> None:
    class _S:
        supabase_url = ""

    assert expected_jwt_issuer(_S()) is None


def test_resolve_current_user_id_uses_jwt_when_secret_present(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_JWT_SECRET", _SECRET)
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "false")

    token = _make_token(
        sub="22222222-2222-2222-2222-222222222222",
        issuer="https://example.supabase.co/auth/v1",
    )
    resolved = resolve_current_user_id(f"Bearer {token}", None)
    assert resolved == "22222222-2222-2222-2222-222222222222"


def test_resolve_current_user_id_falls_back_to_x_user_id_in_dev(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "")
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "true")

    resolved = resolve_current_user_id(None, "alice")
    assert resolved == "alice"


def test_resolve_current_user_id_rejects_missing_auth(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "")
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "false")

    with pytest.raises(HTTPException) as exc:
        resolve_current_user_id(None, None)
    assert exc.value.status_code == 401


def test_resolve_current_user_id_rejects_wrong_issuer_token(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Başka Supabase projesinin imzaladığı token (yanlış issuer) reddedilmeli."""
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_JWT_SECRET", _SECRET)
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "false")

    token = _make_token(issuer="https://attacker.supabase.co/auth/v1")
    with pytest.raises(HTTPException) as exc:
        resolve_current_user_id(f"Bearer {token}", None)
    assert exc.value.status_code == 401


def test_resolve_current_user_id_rejects_expired_jwt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.setenv("SUPABASE_JWT_SECRET", _SECRET)
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "true")

    token = _make_token(exp_offset=-100)
    # Süresi dolmuş token X-User-Id'ye düşmemeli — yerel doğrulama hatası 401 ile patlar.
    with pytest.raises(HTTPException) as exc:
        resolve_current_user_id(f"Bearer {token}", "alice")
    assert exc.value.status_code == 401


# ---------------------------------------------------------------------------
# ES256 / JWKS doğrulama testleri (yeni Supabase asimetrik imzalama anahtarları)
# ---------------------------------------------------------------------------


class _SettingsStub:
    """verify_supabase_jwt için minimal settings double'ı."""

    def __init__(self, supabase_url: str = _PROJECT_URL, supabase_jwt_secret: str = "") -> None:
        self.supabase_url = supabase_url
        self.supabase_jwt_secret = supabase_jwt_secret


@pytest.fixture
def es256_private_key() -> ec.EllipticCurvePrivateKey:
    return ec.generate_private_key(ec.SECP256R1())


def _patch_jwks(
    monkeypatch: pytest.MonkeyPatch,
    private_key: ec.EllipticCurvePrivateKey,
    *,
    kid: str = _ES256_KID,
) -> None:
    """PyJWKClient'in network çağrısını in-memory JWKS ile değiştir."""
    jwk = ECAlgorithm.to_jwk(private_key.public_key(), as_dict=True)
    jwk.update({"kid": kid, "alg": "ES256", "use": "sig"})
    monkeypatch.setattr(PyJWKClient, "fetch_data", lambda self: {"keys": [jwk]})


def _make_es256_token(
    private_key: ec.EllipticCurvePrivateKey,
    *,
    sub: str = "33333333-3333-3333-3333-333333333333",
    exp_offset: int = 3600,
    audience: str | None = "authenticated",
    issuer: str | None = _PROJECT_ISSUER,
    kid: str = _ES256_KID,
) -> str:
    payload: dict[str, object] = {"sub": sub, "exp": int(time.time()) + exp_offset}
    if audience is not None:
        payload["aud"] = audience
    if issuer is not None:
        payload["iss"] = issuer
    return jwt.encode(payload, private_key, algorithm="ES256", headers={"kid": kid})


def test_verify_supabase_jwt_es256_valid_token(
    monkeypatch: pytest.MonkeyPatch,
    es256_private_key: ec.EllipticCurvePrivateKey,
) -> None:
    _patch_jwks(monkeypatch, es256_private_key)
    token = _make_es256_token(es256_private_key)
    payload = verify_supabase_jwt(token, _SettingsStub())
    assert payload["sub"] == "33333333-3333-3333-3333-333333333333"
    assert payload["iss"] == _PROJECT_ISSUER


def test_verify_supabase_jwt_es256_expired_token(
    monkeypatch: pytest.MonkeyPatch,
    es256_private_key: ec.EllipticCurvePrivateKey,
) -> None:
    _patch_jwks(monkeypatch, es256_private_key)
    token = _make_es256_token(es256_private_key, exp_offset=-100)
    with pytest.raises(HTTPException) as exc:
        verify_supabase_jwt(token, _SettingsStub())
    assert exc.value.status_code == 401
    assert "süresi doldu" in exc.value.detail


def test_verify_supabase_jwt_es256_wrong_audience(
    monkeypatch: pytest.MonkeyPatch,
    es256_private_key: ec.EllipticCurvePrivateKey,
) -> None:
    _patch_jwks(monkeypatch, es256_private_key)
    token = _make_es256_token(es256_private_key, audience="not-authenticated")
    with pytest.raises(HTTPException) as exc:
        verify_supabase_jwt(token, _SettingsStub())
    assert exc.value.status_code == 401
    assert "Geçersiz" in exc.value.detail


def test_verify_supabase_jwt_es256_wrong_issuer(
    monkeypatch: pytest.MonkeyPatch,
    es256_private_key: ec.EllipticCurvePrivateKey,
) -> None:
    _patch_jwks(monkeypatch, es256_private_key)
    token = _make_es256_token(es256_private_key, issuer="https://attacker.supabase.co/auth/v1")
    with pytest.raises(HTTPException) as exc:
        verify_supabase_jwt(token, _SettingsStub())
    assert exc.value.status_code == 401


def test_verify_supabase_jwt_es256_wrong_signing_key(
    monkeypatch: pytest.MonkeyPatch,
    es256_private_key: ec.EllipticCurvePrivateKey,
) -> None:
    """JWKS'teki anahtardan farklı bir anahtarla imzalanan token reddedilmeli."""
    _patch_jwks(monkeypatch, es256_private_key)
    other_key = ec.generate_private_key(ec.SECP256R1())
    token = _make_es256_token(other_key)
    with pytest.raises(HTTPException) as exc:
        verify_supabase_jwt(token, _SettingsStub())
    assert exc.value.status_code == 401
    assert "Geçersiz" in exc.value.detail


def test_verify_supabase_jwt_es256_jwks_fetch_failure(
    monkeypatch: pytest.MonkeyPatch,
    es256_private_key: ec.EllipticCurvePrivateKey,
) -> None:
    """JWKS endpoint'ine ulaşılamazsa blanket 500 değil net 401 dönmeli."""

    def _raise(self: PyJWKClient) -> dict[str, object]:
        raise PyJWKClientError("connection failed")

    monkeypatch.setattr(PyJWKClient, "fetch_data", _raise)
    token = _make_es256_token(es256_private_key)
    with pytest.raises(HTTPException) as exc:
        verify_supabase_jwt(token, _SettingsStub())
    assert exc.value.status_code == 401


def test_verify_supabase_jwt_es256_malformed_payload_returns_401(
    monkeypatch: pytest.MonkeyPatch,
    es256_private_key: ec.EllipticCurvePrivateKey,
) -> None:
    """Geçerli ES256 header + base64-geçerli ama JSON olmayan payload → 401, 500 değil.

    PyJWKClient.get_signing_key_from_jwt token payload'ını parse ederken
    DecodeError (InvalidTokenError alt sınıfı, PyJWKClientError DEĞİL) fırlatır;
    yakalanmazsa korumalı her endpoint'te 500'e dönüşür (YÜKSEK bulgu regresyonu).
    """
    _patch_jwks(monkeypatch, es256_private_key)

    def _b64url(data: bytes) -> str:
        return base64.urlsafe_b64encode(data).rstrip(b"=").decode()

    header = _b64url(json.dumps({"alg": "ES256", "typ": "JWT", "kid": _ES256_KID}).encode())
    payload = _b64url(b"bu-bir-json-degil")  # base64 olarak geçerli, JSON olarak geçersiz
    token = f"{header}.{payload}.{_b64url(b'imza')}"
    with pytest.raises(HTTPException) as exc:
        verify_supabase_jwt(token, _SettingsStub())
    assert exc.value.status_code == 401
    assert "Geçersiz" in exc.value.detail


def test_verify_supabase_jwt_es256_requires_supabase_url(
    es256_private_key: ec.EllipticCurvePrivateKey,
) -> None:
    token = _make_es256_token(es256_private_key, issuer=None)
    with pytest.raises(HTTPException) as exc:
        verify_supabase_jwt(token, _SettingsStub(supabase_url=""))
    assert exc.value.status_code == 401


def test_verify_supabase_jwt_hs256_fallback_still_works() -> None:
    """Legacy HS256 projeler: secret tanımlıysa shared-secret yolu çalışmalı."""
    token = _make_token(issuer=_PROJECT_ISSUER)
    payload = verify_supabase_jwt(token, _SettingsStub(supabase_jwt_secret=_SECRET))
    assert payload["sub"] == "11111111-1111-1111-1111-111111111111"


def test_verify_supabase_jwt_hs256_without_secret_rejected() -> None:
    """HS256 token gelir ama secret yapılandırılmamışsa 401 (JWKS'e düşmez)."""
    token = _make_token(issuer=_PROJECT_ISSUER)
    with pytest.raises(HTTPException) as exc:
        verify_supabase_jwt(token, _SettingsStub(supabase_jwt_secret=""))
    assert exc.value.status_code == 401


def test_verify_supabase_jwt_rejects_unsupported_alg() -> None:
    """ES256/HS256 dışındaki algoritmalar (örn. HS512) reddedilmeli."""
    payload = {"sub": "x", "exp": int(time.time()) + 60, "aud": "authenticated"}
    token = jwt.encode(payload, _SECRET * 2, algorithm="HS512")
    with pytest.raises(HTTPException) as exc:
        verify_supabase_jwt(token, _SettingsStub(supabase_jwt_secret=_SECRET))
    assert exc.value.status_code == 401


def test_verify_supabase_jwt_rejects_garbage_token() -> None:
    with pytest.raises(HTTPException) as exc:
        verify_supabase_jwt("not-a-jwt", _SettingsStub(supabase_jwt_secret=_SECRET))
    assert exc.value.status_code == 401


def test_jwt_verification_configured() -> None:
    assert jwt_verification_configured(_SettingsStub()) is True
    assert jwt_verification_configured(_SettingsStub(supabase_url="")) is False
    assert (
        jwt_verification_configured(_SettingsStub(supabase_url="", supabase_jwt_secret=_SECRET))
        is True
    )


def test_resolve_current_user_id_verifies_es256_token(
    monkeypatch: pytest.MonkeyPatch,
    es256_private_key: ec.EllipticCurvePrivateKey,
) -> None:
    """Uçtan uca: JWT secret YOK, sadece SUPABASE_URL var → JWKS/ES256 yolu çalışmalı."""
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("SUPABASE_URL", _PROJECT_URL)
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "")
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "false")

    _patch_jwks(monkeypatch, es256_private_key)
    token = _make_es256_token(es256_private_key, sub="44444444-4444-4444-4444-444444444444")
    resolved = resolve_current_user_id(f"Bearer {token}", None)
    assert resolved == "44444444-4444-4444-4444-444444444444"
