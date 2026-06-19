from __future__ import annotations

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from app.api.deps import get_data_store
from app.api.rate_limit import limiter
from app.core.config import get_settings
from app.core.security import (
    extract_bearer_token,
    jwt_verification_configured,
    verify_supabase_jwt,
)
from app.schemas.profile import SessionResponse, SupabaseSessionRequest
from app.services.store import StoreProtocol

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/session/supabase", response_model=SessionResponse)
@limiter.limit("20/minute")
async def create_supabase_session(
    request: Request,
    payload: SupabaseSessionRequest,
    authorization: str | None = Header(default=None),
    store: StoreProtocol = Depends(get_data_store),
) -> SessionResponse:
    settings = get_settings()
    access_token = payload.access_token or extract_bearer_token(authorization)
    auth_mode = "development-fallback"
    user_id = str(payload.user_id) if payload.user_id is not None else None
    email = payload.email
    full_name = payload.full_name

    if access_token:
        if jwt_verification_configured(settings):
            # Production / yapılandırılmış dev: ES256 (JWKS) veya HS256 (secret) doğrulaması.
            # JWKS cache miss'inde PyJWKClient bloklayıcı network I/O yapar —
            # event loop'u kilitlememek için threadpool'da çalıştırılır.
            jwt_payload = await run_in_threadpool(verify_supabase_jwt, access_token, settings)
            user_id = str(jwt_payload.get("sub") or user_id or "")
            email = jwt_payload.get("email") or email
            user_metadata = jwt_payload.get("user_metadata") or {}
            full_name = user_metadata.get("full_name") or user_metadata.get("name") or full_name
            auth_mode = "supabase"
            if not user_id:
                raise HTTPException(status_code=401, detail="Geçersiz oturum jetonu.")
        elif not settings.auth_dev_fallback_enabled:
            raise HTTPException(
                status_code=401,
                detail="JWT doğrulaması yapılandırılmamış; bearer token doğrulanamaz.",
            )
        # Dev fallback enabled + dogrulama yapilandirilmamis: payload.user_id ile devam et.

    if not user_id:
        raise HTTPException(
            status_code=400,
            detail="user_id is required when access_token is not provided.",
        )

    profile = store.ensure_profile(user_id, email, full_name)
    return SessionResponse(
        user_id=user_id,
        email=profile["email"],
        profile_completed=bool(profile["full_name"]),
        created_at=profile["created_at"],
        auth_mode=auth_mode,
    )
