from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.deps import get_current_user_id, get_data_store
from app.schemas.profile import (
    DeviceTokenRequest,
    DeviceTokenResponse,
    ProfileResponse,
    ProfileUpdateRequest,
)
from app.services.store import StoreProtocol

router = APIRouter(tags=["profile"])


@router.get("/me", response_model=ProfileResponse)
async def get_me(
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> ProfileResponse:
    return ProfileResponse.model_validate(store.get_profile(user_id))


@router.patch("/me", response_model=ProfileResponse)
async def update_me(
    payload: ProfileUpdateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> ProfileResponse:
    profile = store.update_profile(user_id, payload.model_dump(exclude_unset=True))
    return ProfileResponse.model_validate(profile)


@router.post("/devices", response_model=DeviceTokenResponse)
async def register_device(
    payload: DeviceTokenRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> DeviceTokenResponse:
    return DeviceTokenResponse.model_validate(store.register_device(user_id, payload.model_dump()))
