from __future__ import annotations

import pytest

from app.core.config import Settings

_LONG_SECRET = "x" * 32


def _production_env(monkeypatch: pytest.MonkeyPatch) -> None:
    """Geçerli bir üretim yapılandırması kur; testler tek tek bozar."""
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "false")
    monkeypatch.setenv("DATABASE_URL", "postgresql://user:pw@db:5432/darling")
    monkeypatch.setenv("JWT_SECRET", _LONG_SECRET)
    monkeypatch.setenv("STORAGE_SIGNING_SECRET", _LONG_SECRET)
    monkeypatch.setenv("INTERNAL_JOB_TOKEN", _LONG_SECRET)
    monkeypatch.setenv("BACKEND_CORS_ORIGINS", "https://app.example.com")
    monkeypatch.setenv("RESEND_API_KEY", "re_test_key")
    monkeypatch.setenv("MAIL_FROM", "Bizim Anilarimiz <hello@example.com>")
    monkeypatch.setenv("PUBLIC_API_BASE_URL", "https://api.example.com")
    monkeypatch.setenv("PUBLIC_WEB_BASE_URL", "https://example.com")
    monkeypatch.setenv("STORAGE_ROOT", "/data/storage")


def test_valid_production_settings_load(monkeypatch: pytest.MonkeyPatch) -> None:
    _production_env(monkeypatch)
    settings = Settings()
    assert settings.is_production
    assert settings.database_url.startswith("postgresql://")
    assert settings.mail_enabled


@pytest.mark.parametrize(
    ("variable", "expected_message"),
    [
        ("DATABASE_URL", "DATABASE_URL"),
        ("JWT_SECRET", "JWT_SECRET"),
        ("STORAGE_SIGNING_SECRET", "STORAGE_SIGNING_SECRET"),
        ("INTERNAL_JOB_TOKEN", "INTERNAL_JOB_TOKEN"),
        ("BACKEND_CORS_ORIGINS", "BACKEND_CORS_ORIGINS"),
        ("RESEND_API_KEY", "RESEND_API_KEY"),
        ("MAIL_FROM", "MAIL_FROM"),
    ],
)
def test_production_requires_each_variable(
    monkeypatch: pytest.MonkeyPatch, variable: str, expected_message: str
) -> None:
    _production_env(monkeypatch)
    monkeypatch.setenv(variable, "")
    with pytest.raises(RuntimeError, match=expected_message):
        Settings()


@pytest.mark.parametrize(
    "variable", ["JWT_SECRET", "STORAGE_SIGNING_SECRET", "INTERNAL_JOB_TOKEN"]
)
def test_production_rejects_short_secrets(
    monkeypatch: pytest.MonkeyPatch, variable: str
) -> None:
    _production_env(monkeypatch)
    monkeypatch.setenv(variable, "kisa-sir")
    with pytest.raises(RuntimeError, match="en az 32 karakter"):
        Settings()


def test_production_rejects_dev_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    _production_env(monkeypatch)
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "true")
    with pytest.raises(RuntimeError, match="AUTH_DEV_FALLBACK_ENABLED"):
        Settings()


@pytest.mark.parametrize("origin", ["*", "https://*.example.com", "example.com", "ftp://x.com"])
def test_production_rejects_invalid_cors_origin(
    monkeypatch: pytest.MonkeyPatch, origin: str
) -> None:
    _production_env(monkeypatch)
    monkeypatch.setenv("BACKEND_CORS_ORIGINS", origin)
    with pytest.raises(RuntimeError, match="BACKEND_CORS_ORIGINS"):
        Settings()


def test_production_accepts_multiple_cors_origins(monkeypatch: pytest.MonkeyPatch) -> None:
    _production_env(monkeypatch)
    monkeypatch.setenv(
        "BACKEND_CORS_ORIGINS", "https://app.example.com, https://admin.example.com:8443"
    )
    settings = Settings()
    assert settings.cors_origins == ["https://app.example.com", "https://admin.example.com:8443"]


@pytest.mark.parametrize("variable", ["PUBLIC_API_BASE_URL", "PUBLIC_WEB_BASE_URL"])
def test_production_requires_https_public_urls(
    monkeypatch: pytest.MonkeyPatch, variable: str
) -> None:
    _production_env(monkeypatch)
    monkeypatch.setenv(variable, "http://insecure.example.com")
    with pytest.raises(RuntimeError, match=variable):
        Settings()


def test_development_defaults_are_permissive(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in (
        "APP_ENV",
        "DATABASE_URL",
        "JWT_SECRET",
        "STORAGE_SIGNING_SECRET",
        "INTERNAL_JOB_TOKEN",
        "BACKEND_CORS_ORIGINS",
        "RESEND_API_KEY",
        "MAIL_FROM",
    ):
        monkeypatch.delenv(name, raising=False)
    settings = Settings()
    assert not settings.is_production
    assert settings.auth_dev_fallback_enabled
    assert not settings.mail_enabled


def test_integer_env_must_be_numeric(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("MEMORY_FEED_PAGE_SIZE", "yirmi")
    with pytest.raises(RuntimeError, match="MEMORY_FEED_PAGE_SIZE"):
        Settings()


def test_bucket_names_have_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in (
        "STORAGE_BUCKET_MEMORIES",
        "STORAGE_BUCKET_AVATARS",
        "STORAGE_BUCKET_CAPSULES",
        "STORAGE_BUCKET_BUCKET_PROOFS",
    ):
        monkeypatch.delenv(name, raising=False)
    settings = Settings()
    assert settings.storage_bucket_memories == "memories"
    assert settings.storage_bucket_avatars == "avatars"
    assert settings.storage_bucket_capsules == "capsules"
    assert settings.storage_bucket_bucket_proofs == "bucket-proofs"
