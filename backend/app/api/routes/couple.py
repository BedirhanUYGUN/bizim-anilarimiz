from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from app.api.deps import get_current_user_id, get_data_store
from app.schemas.couple import (
    CoupleResponse,
    CoupleUpdateRequest,
    PairInviteCreateRequest,
    PairInviteRedeemRequest,
    PairInviteRecoverRequest,
    PairInviteRecoverResponse,
    PairInviteResponse,
)
from app.services.store import StoreProtocol

router = APIRouter(tags=["couple"])


@router.post("/pair-invites", response_model=PairInviteResponse)
async def create_pair_invite(
    payload: PairInviteCreateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> PairInviteResponse:
    return PairInviteResponse.model_validate(
        store.create_pair_invite(user_id, payload.invitee_email)
    )


@router.post("/pair-invites/recover", response_model=PairInviteRecoverResponse)
async def recover_pair_invite(
    payload: PairInviteRecoverRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> PairInviteRecoverResponse:
    profile = store.get_profile(user_id)
    profile_email = (profile.get("email") or "").lower().strip()
    request_email = payload.email.lower().strip()
    if not profile_email or profile_email != request_email:
        raise HTTPException(
            status_code=403,
            detail="You can only recover invites sent to your own email.",
        )
    return PairInviteRecoverResponse.model_validate(store.recover_pair_invite(payload.email))


@router.post("/pair-invites/redeem", response_model=CoupleResponse)
async def redeem_pair_invite(
    payload: PairInviteRedeemRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> CoupleResponse:
    return CoupleResponse.model_validate(store.redeem_pair_invite(user_id, payload.code))


@router.get("/couple", response_model=CoupleResponse)
async def get_couple(
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> CoupleResponse:
    return CoupleResponse.model_validate(store.get_couple(user_id))


@router.patch("/couple", response_model=CoupleResponse)
async def update_couple(
    payload: CoupleUpdateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> CoupleResponse:
    return CoupleResponse.model_validate(
        store.update_couple(user_id, payload.model_dump(exclude_unset=True))
    )
