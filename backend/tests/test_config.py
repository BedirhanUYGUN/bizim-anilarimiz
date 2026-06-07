from __future__ import annotations

import pytest

from app.core.config import Settings


def _set_full_prod_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "false")
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-key")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "service-key")
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "jwt-secret")
    monkeypatch.setenv("BACKEND_CORS_ORIGINS", "https://app.example.com")
    # Yeni stil key isimleri ortamdan sızmasın — testler legacy fallback'i hedefler.
    monkeypatch.delenv("SUPABASE_PUBLISHABLE_KEY", raising=False)
    monkeypatch.delenv("SUPABASE_SECRET_KEY", raising=False)


def test_production_rejects_auth_dev_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "true")

    with pytest.raises(RuntimeError, match="AUTH_DEV_FALLBACK_ENABLED"):
        Settings()


def test_production_requires_supabase_url(monkeypatch: pytest.MonkeyPatch) -> None:
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv("SUPABASE_URL", "")

    with pytest.raises(RuntimeError, match="SUPABASE_URL"):
        Settings()


def test_production_does_not_require_jwt_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    """JWT secret artık zorunlu değil — ES256/JWKS projelerinde token doğrulaması
    SUPABASE_URL üzerinden yapılır."""
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "")

    settings = Settings()
    assert settings.supabase_jwt_secret == ""


def test_production_requires_secret_key(monkeypatch: pytest.MonkeyPatch) -> None:
    """Ne SUPABASE_SECRET_KEY ne SUPABASE_SERVICE_ROLE_KEY varsa production reddedilmeli."""
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "")

    with pytest.raises(RuntimeError, match="SUPABASE_SECRET_KEY"):
        Settings()


def test_production_requires_publishable_key(monkeypatch: pytest.MonkeyPatch) -> None:
    """Ne SUPABASE_PUBLISHABLE_KEY ne SUPABASE_ANON_KEY varsa production reddedilmeli."""
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv("SUPABASE_ANON_KEY", "")

    with pytest.raises(RuntimeError, match="SUPABASE_PUBLISHABLE_KEY"):
        Settings()


def test_production_accepts_new_style_keys_only(monkeypatch: pytest.MonkeyPatch) -> None:
    """Sadece yeni stil key isimleri (publishable/secret) ile production geçerli olmalı."""
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv("SUPABASE_ANON_KEY", "")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "")
    monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "sb_secret_test")

    settings = Settings()
    assert settings.supabase_publishable_key == "sb_publishable_test"
    assert settings.supabase_secret_key == "sb_secret_test"


def test_new_style_keys_win_over_legacy(monkeypatch: pytest.MonkeyPatch) -> None:
    """Yeni ve legacy isimler birlikte doluysa yeni stil kazanmalı."""
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "legacy-anon")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "legacy-service")
    monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_new")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "sb_secret_new")

    settings = Settings()
    assert settings.supabase_publishable_key == "sb_publishable_new"
    assert settings.supabase_secret_key == "sb_secret_new"


def test_legacy_keys_fallback_when_new_style_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    """Yeni stil isimler boşken legacy isimler kullanılmalı (mevcut dev kurulumu)."""
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "legacy-anon")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "legacy-service")
    monkeypatch.delenv("SUPABASE_PUBLISHABLE_KEY", raising=False)
    monkeypatch.delenv("SUPABASE_SECRET_KEY", raising=False)

    settings = Settings()
    assert settings.supabase_publishable_key == "legacy-anon"
    assert settings.supabase_secret_key == "legacy-service"


def test_production_requires_cors_origins(monkeypatch: pytest.MonkeyPatch) -> None:
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv("BACKEND_CORS_ORIGINS", "")

    with pytest.raises(RuntimeError, match="BACKEND_CORS_ORIGINS"):
        Settings()


def test_production_accepts_full_env(monkeypatch: pytest.MonkeyPatch) -> None:
    _set_full_prod_env(monkeypatch)
    settings = Settings()
    assert settings.is_production is True
    assert settings.cors_origins == ["https://app.example.com"]
    assert settings.auth_dev_fallback_enabled is False


def test_production_alias_prod_also_triggers_validation(monkeypatch: pytest.MonkeyPatch) -> None:
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv("APP_ENV", "prod")
    settings = Settings()
    assert settings.is_production is True


def test_production_whitespace_env_is_normalized(monkeypatch: pytest.MonkeyPatch) -> None:
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv("APP_ENV", "  PRODUCTION  ")
    settings = Settings()
    assert settings.is_production is True


def test_production_get_store_rejects_inmemory_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """get_store() production'da Supabase env'leri eksikse RuntimeError fırlatmalı.

    Settings._validate_production_settings normalde bunu önceden engeller; ancak
    Settings doğrudan instance edilirse (örn. testte cache bypass), get_store()
    de defansif olarak InMemoryStore'a düşmemeli.
    """
    from app.core import config
    from app.services import store as store_module

    # Önce yapılandırma doğrulamasını bypass etmek için minimum prod env'i hazırla,
    # sonra get_store içine girdiğimizde Supabase URL'i temizle.
    _set_full_prod_env(monkeypatch)
    settings = config.Settings()
    settings.supabase_url = ""

    # store modülü get_settings'i kendi namespace'inden çağırır — orayı patch et.
    monkeypatch.setattr(store_module, "get_settings", lambda: settings)
    # Mevcut singleton store'u sıfırla.
    monkeypatch.setattr(store_module, "SUPABASE_STORE", None)

    with pytest.raises(RuntimeError, match="Production"):
        store_module.get_store()


def test_production_rejects_wildcard_cors_origin(monkeypatch: pytest.MonkeyPatch) -> None:
    """CORS origin olarak `*` verilmesi production'da reddedilmeli."""
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv("BACKEND_CORS_ORIGINS", "*")

    with pytest.raises(RuntimeError, match="wildcard"):
        Settings()


def test_production_rejects_partial_wildcard_cors(monkeypatch: pytest.MonkeyPatch) -> None:
    """Subdomain wildcard (`https://*.example.com`) da reddedilmeli."""
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv("BACKEND_CORS_ORIGINS", "https://*.example.com")

    with pytest.raises(RuntimeError, match="wildcard"):
        Settings()


def test_production_rejects_invalid_origin_scheme(monkeypatch: pytest.MonkeyPatch) -> None:
    """Scheme'siz origin (`example.com`) production'da reddedilmeli."""
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv("BACKEND_CORS_ORIGINS", "example.com")

    with pytest.raises(RuntimeError, match="geçersiz origin"):
        Settings()


def test_production_rejects_invalid_scheme_among_valid(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Birden fazla origin'den biri geçersizse tümü reddedilmeli."""
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv(
        "BACKEND_CORS_ORIGINS",
        "https://app.example.com,ftp://bad.example.com",
    )

    with pytest.raises(RuntimeError, match="geçersiz origin"):
        Settings()


def test_production_accepts_multiple_valid_origins(monkeypatch: pytest.MonkeyPatch) -> None:
    """http(s):// scheme'li, wildcard içermeyen origin'ler kabul edilmeli."""
    _set_full_prod_env(monkeypatch)
    monkeypatch.setenv(
        "BACKEND_CORS_ORIGINS",
        "https://app.example.com,http://localhost:8080,https://api.example.com",
    )

    settings = Settings()
    assert settings.cors_origins == [
        "https://app.example.com",
        "http://localhost:8080",
        "https://api.example.com",
    ]


def test_development_does_not_require_supabase(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "true")
    monkeypatch.setenv("SUPABASE_URL", "")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "")
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "")
    monkeypatch.delenv("SUPABASE_PUBLISHABLE_KEY", raising=False)
    monkeypatch.delenv("SUPABASE_SECRET_KEY", raising=False)
    monkeypatch.setenv("BACKEND_CORS_ORIGINS", "")

    # Should not raise — dev fallback is permitted.
    settings = Settings()
    assert settings.is_production is False
    assert settings.cors_origins == []
