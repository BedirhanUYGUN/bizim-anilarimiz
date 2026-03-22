from __future__ import annotations

from fastapi import APIRouter, Depends, Header, HTTPException

from app.api.deps import get_data_store
from app.core.security import extract_bearer_token
from app.schemas.profile import SessionResponse, SupabaseSessionRequest
from app.services.store import StoreProtocol

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/session/supabase", response_model=SessionResponse)
async def create_supabase_session(
    payload: SupabaseSessionRequest,
    authorization: str | None = Header(default=None),
    store: StoreProtocol = Depends(get_data_store),
) -> SessionResponse:
    access_token = payload.access_token or extract_bearer_token(authorization)
    auth_mode = "development-fallback"
    user_id = payload.user_id
    email = payload.email
    full_name = payload.full_name

    if access_token:
        auth_user = store.verify_access_token(access_token)
        user_id = str(auth_user["id"])
        email = auth_user.get("email") or email
        full_name = (
            auth_user.get("user_metadata", {}).get("full_name")
            or auth_user.get("user_metadata", {}).get("name")
            or full_name
        )
        auth_mode = "supabase"

    if not user_id:
        raise HTTPException(status_code=400, detail="user_id is required when access_token is not provided.")

    profile = store.ensure_profile(user_id, email, full_name)
    return SessionResponse(
        user_id=user_id,
        email=profile["email"],
        profile_completed=bool(profile["full_name"]),
        created_at=profile["created_at"],
        auth_mode=auth_mode,
    )
