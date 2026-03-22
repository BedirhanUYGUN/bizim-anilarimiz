from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.deps import get_current_user_id, get_data_store
from app.schemas.couple import (
    CoupleResponse,
    CoupleUpdateRequest,
    PairInviteRedeemRequest,
    PairInviteResponse,
)
from app.services.store import StoreProtocol

router = APIRouter(tags=["couple"])


@router.post("/pair-invites", response_model=PairInviteResponse)
async def create_pair_invite(
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> PairInviteResponse:
    return PairInviteResponse.model_validate(store.create_pair_invite(user_id))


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
