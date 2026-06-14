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


def _normalize_env(value: str) -> str:
    return value.strip().lower()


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
        self.memory_feed_page_size = int(os.getenv("MEMORY_FEED_PAGE_SIZE", "20"))
        # B-009: TTL kısaltıldı (48 → 24). Kullanıcı 24 saat içinde yanıt vermezse
        # daveti yeniler; bekleyen davet sayısı azalır, "kaybolan kod" sızıntısı daralır.
        self.invite_ttl_hours = int(os.getenv("INVITE_TTL_HOURS", "24"))
        self.supabase_url = os.getenv("SUPABASE_URL", "")
        # API key migrasyonu: yeni stil isimler (sb_publishable_/sb_secret_) öncelikli,
        # legacy isimler (anon/service_role) fallback. İkisi de doluysa yeni stil kazanır.
        self.supabase_publishable_key = (
            os.getenv("SUPABASE_PUBLISHABLE_KEY", "") or os.getenv("SUPABASE_ANON_KEY", "")
        )
        self.supabase_secret_key = (
            os.getenv("SUPABASE_SECRET_KEY", "") or os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
        )
        # Sadece legacy HS256 imzalı projeler için gerekli; ES256/JWKS projelerinde boş kalabilir.
        self.supabase_jwt_secret = os.getenv("SUPABASE_JWT_SECRET", "")
        self.supabase_timeout_seconds = float(os.getenv("SUPABASE_TIMEOUT_SECONDS", "15"))
        self.internal_job_token = os.getenv("INTERNAL_JOB_TOKEN", "")
        self.storage_bucket_memories = os.getenv("SUPABASE_STORAGE_BUCKET_MEMORIES", "memories")
        self.storage_bucket_avatars = os.getenv("SUPABASE_STORAGE_BUCKET_AVATARS", "avatars")
        self.storage_bucket_capsules = os.getenv("SUPABASE_STORAGE_BUCKET_CAPSULES", "capsules")
        self.storage_bucket_bucket_proofs = os.getenv(
            "SUPABASE_STORAGE_BUCKET_BUCKET_PROOFS", "bucket-proofs"
        )

        if self.is_production:
            self._validate_production_settings()

    @property
    def is_production(self) -> bool:
        return _normalize_env(self.app_env) in _PRODUCTION_ENV_VALUES

    def _validate_production_settings(self) -> None:
        """Fail-fast: production ortamında zorunlu env'lerin tamamı sağlanmalı."""
        # Not: SUPABASE_JWT_SECRET artık zorunlu DEĞİL — token doğrulaması
        # SUPABASE_URL üzerinden JWKS (ES256) ile yapılır; secret sadece legacy
        # HS256 projeler için gereklidir.
        missing: list[str] = []
        if not self.supabase_url:
            missing.append("SUPABASE_URL")
        if not self.supabase_publishable_key:
            missing.append("SUPABASE_PUBLISHABLE_KEY (veya SUPABASE_ANON_KEY)")
        if not self.supabase_secret_key:
            missing.append("SUPABASE_SECRET_KEY (veya SUPABASE_SERVICE_ROLE_KEY)")
        if not self.cors_origins:
            missing.append("BACKEND_CORS_ORIGINS")
        if missing:
            raise RuntimeError(
                "Üretim ortamı için zorunlu env değişkenleri eksik: "
                + ", ".join(missing)
            )
        if self.auth_dev_fallback_enabled:
            raise RuntimeError(
                "AUTH_DEV_FALLBACK_ENABLED must be false when APP_ENV=production."
            )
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
