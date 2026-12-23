"""İstek başına kimlik çözümü.

Uygulama kendi access token'larını üretir (bkz. `app/services/auth.py`); burada
gelen isteğin sahibini belirler ve oturumunun hâlâ geçerli olduğunu kullanıcı
kaydından doğrularız.

Geliştirme kolaylığı için `AUTH_DEV_FALLBACK_ENABLED=true` iken token yerine
`X-User-Id` başlığı kabul edilir. Bu bayrak production'da açık olamaz —
`Settings._validate_production_settings` başlatmayı reddeder.
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING

from fastapi import HTTPException, status

from app.core.config import get_settings
from app.services.auth import decode_access_token

if TYPE_CHECKING:
    from app.services.store import StoreProtocol

logger = logging.getLogger(__name__)


def _invalid_token_error() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Geçersiz oturum jetonu.",
    )


def extract_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authorization header must use Bearer token format.",
        )
    return parts[1]


def verify_access_token(token: str, settings) -> dict:
    """Access token'ı doğrula ve payload'ını döndür."""
    return decode_access_token(token, secret=settings.jwt_secret)


def jwt_verification_configured(settings) -> bool:
    """Token doğrulaması yapılandırılmış mı? (`JWT_SECRET` var mı)"""
    return bool(getattr(settings, "jwt_secret", ""))


def resolve_current_user_id(
    authorization: str | None,
    x_user_id: str | None,
    store: StoreProtocol,
) -> str:
    settings = get_settings()
    access_token = extract_bearer_token(authorization)

    if access_token:
        if jwt_verification_configured(settings):
            payload = verify_access_token(access_token, settings)
            sub = payload.get("sub")
            if not sub:
                raise _invalid_token_error()
            user = store.get_user_by_id(str(sub))
            # `sv` taşımayan token bu alan eklenmeden önce üretilmiştir: sürüm 0.
            if (
                user is None
                or user.get("disabled_at") is not None
                or payload.get("sv", 0) != user["session_version"]
            ):
                raise _invalid_token_error()
            return str(sub)
        # Dev fallback: JWT_SECRET yok ama dev mode + X-User-Id verilmiş.
        if settings.auth_dev_fallback_enabled and x_user_id:
            return x_user_id
        raise _invalid_token_error()

    if settings.auth_dev_fallback_enabled and x_user_id:
        return x_user_id

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Geçerli bir oturum jetonu gerekli.",
    )
