from __future__ import annotations

from fastapi import HTTPException, status

from app.core.config import get_settings
from app.services.store import get_store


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


def resolve_current_user_id(
    authorization: str | None,
    x_user_id: str | None,
) -> str:
    settings = get_settings()
    access_token = extract_bearer_token(authorization)
    if access_token:
        store = get_store()
        user = store.verify_access_token(access_token)
        return str(user["id"])

    if settings.auth_dev_fallback_enabled and x_user_id:
        return x_user_id

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Provide a valid Supabase Bearer token or enable development fallback.",
    )
