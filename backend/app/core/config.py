from __future__ import annotations

import os
import re
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[3] / ".env")


_PRODUCTION_ENV_VALUES = {"production", "prod"}

# Production CORS origin formatı: scheme://host[:port]
# Wildcard ('*') ve kısmi wildcard ('https://*.example.com') KESINLIKLE yasak.
_CORS_ORIGIN_REGEX = re.compile(r"^https?://[^\s*]+$")

# İmzalama anahtarları için asgari uzunluk. 32 karakter, 128 bitlik bir sırrın
# base64/hex yazımına karşılık gelir; altı brute-force'a açıktır.
_MIN_SECRET_LENGTH = 32


def _normalize_env(value: str) -> str:
    return value.strip().lower()


def _int_env(name: str, default: int) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise RuntimeError(f"{name} tam sayı olmalı, alınan: {raw!r}") from exc


class Settings:
    def __init__(self) -> None:
        self.app_name = os.getenv("APP_NAME", "Bizim Anilarimiz API")
        self.app_env = os.getenv("APP_ENV", "development")
        self.auth_dev_fallback_enabled = (
            os.getenv("AUTH_DEV_FALLBACK_ENABLED", "true").strip().lower() == "true"
        )
        self.cors_origins = [
            origin.strip()
            for origin in os.getenv("BACKEND_CORS_ORIGINS", "").split(",")
            if origin.strip()
        ]
        self.memory_feed_page_size = _int_env("MEMORY_FEED_PAGE_SIZE", 20)
        # B-009: TTL kısaltıldı (48 → 24). Kullanıcı 24 saat içinde yanıt vermezse
        # daveti yeniler; bekleyen davet sayısı azalır, "kaybolan kod" sızıntısı daralır.
        self.invite_ttl_hours = _int_env("INVITE_TTL_HOURS", 24)
        self.internal_job_token = os.getenv("INTERNAL_JOB_TOKEN", "")

        # -- veritabanı ------------------------------------------------------
        self.database_url = os.getenv("DATABASE_URL", "")
        self.db_pool_size = _int_env("DB_POOL_SIZE", 10)
        self.db_timeout_seconds = float(os.getenv("DB_TIMEOUT_SECONDS", "15"))

        # -- kimlik doğrulama ------------------------------------------------
        self.jwt_secret = os.getenv("JWT_SECRET", "")
        self.access_token_ttl_minutes = _int_env("ACCESS_TOKEN_TTL_MINUTES", 30)
        self.refresh_token_ttl_days = _int_env("REFRESH_TOKEN_TTL_DAYS", 60)
        # E-posta doğrulama ve şifre sıfırlama bağlantılarının ömrü.
        self.email_token_ttl_minutes = _int_env("EMAIL_TOKEN_TTL_MINUTES", 60)
        # Kayıt sırasında e-posta doğrulaması zorunlu mu? Doğrulanmamış kullanıcı
        # giriş yapamaz. Dev ortamında kapalı başlar.
        self.require_email_verification = (
            os.getenv("REQUIRE_EMAIL_VERIFICATION", "false").strip().lower() == "true"
        )

        # -- dosya deposu ----------------------------------------------------
        self.storage_root = os.getenv("STORAGE_ROOT", "./var/storage")
        self.storage_signing_secret = os.getenv("STORAGE_SIGNING_SECRET", "")
        self.storage_bucket_memories = os.getenv("STORAGE_BUCKET_MEMORIES", "memories")
        self.storage_bucket_avatars = os.getenv("STORAGE_BUCKET_AVATARS", "avatars")
        self.storage_bucket_capsules = os.getenv("STORAGE_BUCKET_CAPSULES", "capsules")
        self.storage_bucket_bucket_proofs = os.getenv("STORAGE_BUCKET_BUCKET_PROOFS", "bucket-proofs")
        # Kişi başına kota ve diskte her zaman boş kalacak alan. 0 = kapalı.
        self.storage_quota_mb_per_user = _int_env("STORAGE_QUOTA_MB_PER_USER", 1024)
        self.storage_min_free_mb = _int_env("STORAGE_MIN_FREE_MB", 2048)

        # -- dış adresler ve e-posta ------------------------------------------
        # İmzalı dosya bağlantıları bu adres üzerinden üretilir; mobil istemci
        # bunu doğrudan açar.
        self.public_api_base_url = os.getenv("PUBLIC_API_BASE_URL", "http://127.0.0.1:8000")
        # Şifre sıfırlama / e-posta doğrulama bağlantılarının gittiği web adresi.
        self.public_web_base_url = os.getenv("PUBLIC_WEB_BASE_URL", "http://127.0.0.1:8000")
        self.resend_api_key = os.getenv("RESEND_API_KEY", "")
        self.mail_from = os.getenv("MAIL_FROM", "")
        self.mail_timeout_seconds = float(os.getenv("MAIL_TIMEOUT_SECONDS", "10"))

        if self.is_production:
            self._validate_production_settings()

    @property
    def is_production(self) -> bool:
        return _normalize_env(self.app_env) in _PRODUCTION_ENV_VALUES

    @property
    def mail_enabled(self) -> bool:
        """E-posta gönderimi yapılandırılmış mı?

        Yapılandırılmamışsa akışlar çalışmaya devam eder (kullanıcıya aynı yanıt
        döner) ama gönderim yerine uyarı loglanır — geliştirme kolaylığı.
        """
        return bool(self.resend_api_key and self.mail_from)

    def _validate_production_settings(self) -> None:
        """Fail-fast: production ortamında zorunlu env'lerin tamamı sağlanmalı."""
        missing: list[str] = []
        if not self.database_url:
            missing.append("DATABASE_URL")
        if not self.jwt_secret:
            missing.append("JWT_SECRET")
        if not self.storage_signing_secret:
            missing.append("STORAGE_SIGNING_SECRET")
        if not self.internal_job_token:
            missing.append("INTERNAL_JOB_TOKEN")
        if not self.cors_origins:
            missing.append("BACKEND_CORS_ORIGINS")
        if not self.resend_api_key:
            missing.append("RESEND_API_KEY")
        if not self.mail_from:
            missing.append("MAIL_FROM")
        if missing:
            raise RuntimeError(
                "Üretim ortamı için zorunlu env değişkenleri eksik: " + ", ".join(missing)
            )

        short = [
            name
            for name, value in (
                ("JWT_SECRET", self.jwt_secret),
                ("STORAGE_SIGNING_SECRET", self.storage_signing_secret),
                ("INTERNAL_JOB_TOKEN", self.internal_job_token),
            )
            if len(value) < _MIN_SECRET_LENGTH
        ]
        if short:
            raise RuntimeError(
                f"Üretimde şu sırlar en az {_MIN_SECRET_LENGTH} karakter olmalı: "
                + ", ".join(short)
            )

        if self.auth_dev_fallback_enabled:
            raise RuntimeError(
                "AUTH_DEV_FALLBACK_ENABLED must be false when APP_ENV=production."
            )

        for name, value in (
            ("PUBLIC_API_BASE_URL", self.public_api_base_url),
            ("PUBLIC_WEB_BASE_URL", self.public_web_base_url),
        ):
            if not value.startswith("https://"):
                raise RuntimeError(f"{name} production'da https:// ile başlamalı: {value!r}")

        # CORS wildcard kabul edilmez — her origin tam (scheme://host[:port]) belirtilmeli.
        for origin in self.cors_origins:
            if origin == "*" or "*" in origin:
                raise RuntimeError(
                    "BACKEND_CORS_ORIGINS production'da wildcard içeremez. "
                    "Her origin'i tam (scheme://host[:port]) belirtin."
                )
            if not _CORS_ORIGIN_REGEX.match(origin):
                raise RuntimeError(
                    f"BACKEND_CORS_ORIGINS production'da geçersiz origin: {origin!r}. "
                    "Beklenen format: http(s)://host[:port]"
                )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
