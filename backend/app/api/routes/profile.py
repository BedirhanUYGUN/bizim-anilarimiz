from __future__ import annotations

from fastapi import APIRouter, Depends, Path

from app.api.deps import get_current_user_id, get_data_store
from app.schemas.common import MessageResponse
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


@router.delete("/me", response_model=MessageResponse)
async def delete_me(
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MessageResponse:
    """F5 / KVKK — Kullanıcı kendini siler. Aktif couple varsa önce arşivlenir
    (partner için verisini koruyarak), sonra profil + ilişkili kayıtlar
    cascade ile temizlenir.
    """
    store.delete_account(user_id)
    return MessageResponse(message="Hesap silindi.")


@router.post("/devices", response_model=DeviceTokenResponse)
async def register_device(
    payload: DeviceTokenRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> DeviceTokenResponse:
    return DeviceTokenResponse.model_validate(store.register_device(user_id, payload.model_dump()))


@router.delete("/devices/{token}", response_model=MessageResponse)
async def unregister_device(
    token: str = Path(
        ...,
        min_length=16,
        max_length=500,
        # F3: token aynı whitelist'e tabi (DeviceTokenRequest ile parite).
        pattern=r"^(ExponentPushToken\[[A-Za-z0-9_\-]+\]|[A-Za-z0-9:_\-]{20,500})$",
    ),
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MessageResponse:
    store.unregister_device(user_id, token)
    return MessageResponse(message="Device unregistered.")
