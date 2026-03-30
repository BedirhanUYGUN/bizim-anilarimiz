from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[3] / ".env")


class Settings:
    def __init__(self) -> None:
        self.app_name = os.getenv("APP_NAME", "Bizim Anilarimiz API")
        self.app_env = os.getenv("APP_ENV", "development")
        self.auth_dev_fallback_enabled = (
            os.getenv("AUTH_DEV_FALLBACK_ENABLED", "true").strip().lower() == "true"
        )
        self.cors_origins = [
            origin.strip()
            for origin in os.getenv("BACKEND_CORS_ORIGINS", "*").split(",")
            if origin.strip()
        ]
        self.memory_feed_page_size = int(os.getenv("MEMORY_FEED_PAGE_SIZE", "20"))
        self.invite_ttl_hours = int(os.getenv("INVITE_TTL_HOURS", "48"))
        self.supabase_url = os.getenv("SUPABASE_URL", "")
        self.supabase_anon_key = os.getenv("SUPABASE_ANON_KEY", "")
        self.supabase_service_role_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
        self.supabase_jwt_secret = os.getenv("SUPABASE_JWT_SECRET", "")
        self.supabase_timeout_seconds = float(os.getenv("SUPABASE_TIMEOUT_SECONDS", "15"))
        self.storage_bucket_memories = os.getenv("SUPABASE_STORAGE_BUCKET_MEMORIES", "memories")
        self.storage_bucket_avatars = os.getenv("SUPABASE_STORAGE_BUCKET_AVATARS", "avatars")
        self.storage_bucket_capsules = os.getenv("SUPABASE_STORAGE_BUCKET_CAPSULES", "capsules")
        self.storage_bucket_bucket_proofs = os.getenv(
            "SUPABASE_STORAGE_BUCKET_BUCKET_PROOFS", "bucket-proofs"
        )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
