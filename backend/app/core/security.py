from __future__ import annotations

import base64
import json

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


def _extract_jwt_subject(token: str) -> str | None:
    """Extract 'sub' claim from a JWT without verification (dev fallback only)."""
    try:
        payload_b64 = token.split(".")[1]
        payload_b64 += "=" * (4 - len(payload_b64) % 4)
        payload = json.loads(base64.urlsafe_b64decode(payload_b64))
        sub = payload.get("sub")
        return str(sub) if sub else None
    except Exception:
        return None


def resolve_current_user_id(
    authorization: str | None,
    x_user_id: str | None,
) -> str:
    settings = get_settings()
    access_token = extract_bearer_token(authorization)
    if access_token:
        try:
            store = get_store()
            user = store.verify_access_token(access_token)
            return str(user["id"])
        except HTTPException as exc:
            if exc.status_code != 501:
                raise
            # Supabase not configured — in dev mode, extract user_id from JWT
            if settings.auth_dev_fallback_enabled:
                jwt_user_id = _extract_jwt_subject(access_token)
                if jwt_user_id:
                    return jwt_user_id

    if settings.auth_dev_fallback_enabled and x_user_id:
        return x_user_id

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Provide a valid Supabase Bearer token or enable development fallback.",
    )
