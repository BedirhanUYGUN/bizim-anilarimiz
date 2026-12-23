from __future__ import annotations

import logging

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool

from app.api.deps import get_current_user_id, get_data_store, get_mailer
from app.api.rate_limit import limiter
from app.schemas.couple import (
    CoupleResponse,
    CoupleUpdateRequest,
    PairInviteCreateRequest,
    PairInviteRecoverRequest,
    PairInviteRecoverResponse,
    PairInviteRedeemRequest,
    PairInviteResponse,
    RestorableCoupleResponse,
    RestoreRequestAnswer,
)
from app.services.mail import Mailer
from app.services.store import StoreProtocol

logger = logging.getLogger(__name__)

router = APIRouter(tags=["couple"])


@router.post("/pair-invites", response_model=PairInviteResponse)
@limiter.limit("10/hour")
async def create_pair_invite(
    request: Request,
    payload: PairInviteCreateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> PairInviteResponse:
    return PairInviteResponse.model_validate(
        store.create_pair_invite(
            user_id,
            payload.invitee_email,
            attach_existing_memories=payload.attach_existing_memories,
        )
    )


@router.post("/pair-invites/recover", response_model=PairInviteRecoverResponse)
@limiter.limit("5/minute")
async def recover_pair_invite(
    request: Request,
    payload: PairInviteRecoverRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> PairInviteRecoverResponse:
    # Adresin sahipliği kanıtlanmadan davet gösterilmez: aksi halde başkasının
    # e-postasıyla kaydolan biri ona gönderilen daveti kullanabilirdi.
    user = store.get_user_by_id(user_id)
    if user is None or user.get("email_verified_at") is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Davetini e-postayla bulmak için önce e-posta adresini doğrula.",
        )
    if user["email"].lower().strip() != payload.email.lower().strip():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Yalnızca kendi e-posta adresine gönderilen davetleri bulabilirsin.",
        )
    return PairInviteRecoverResponse.model_validate(store.recover_pair_invite(user["email"]))


@router.post("/pair-invites/redeem", response_model=CoupleResponse)
@limiter.limit("5/minute")
async def redeem_pair_invite(
    request: Request,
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


@router.get("/couple/restorable", response_model=RestorableCoupleResponse)
@limiter.limit("20/minute")
async def get_restorable_couple(
    request: Request,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> RestorableCoupleResponse:
    return RestorableCoupleResponse.model_validate(store.get_restorable_couple(user_id))


@router.post("/couple/restore", response_model=CoupleResponse)
@limiter.limit("20/minute")
async def restore_couple(
    request: Request,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> CoupleResponse:
    return CoupleResponse.model_validate(await run_in_threadpool(store.restore_couple, user_id))


def _send_restore_request_email(mailer: Mailer, email: dict[str, str | None]) -> None:
    """İstek kaydedildikten sonra çalışır; gönderim hatası isteği etkilemez."""
    try:
        mailer.send_couple_restore_request(**email)
    except Exception:
        logger.exception("couple_restore_request_mail_failed")


@router.post(
    "/couple/restore-requests", response_model=RestorableCoupleResponse, status_code=status.HTTP_201_CREATED
)
@limiter.limit("5/hour")
async def create_restore_request(
    request: Request,
    background_tasks: BackgroundTasks,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
    mailer: Mailer = Depends(get_mailer),
) -> RestorableCoupleResponse:
    result = await run_in_threadpool(store.create_restore_request, user_id)
    background_tasks.add_task(_send_restore_request_email, mailer, result["_email"])
    return RestorableCoupleResponse.model_validate(result)


@router.post("/couple/restore-requests/accept", response_model=CoupleResponse)
@limiter.limit("20/minute")
async def accept_restore_request(
    request: Request,
    payload: RestoreRequestAnswer,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> CoupleResponse:
    couple = await run_in_threadpool(store.accept_restore_request, user_id, str(payload.archived_couple_id))
    return CoupleResponse.model_validate(couple)


@router.post("/couple/restore-requests/decline", response_model=RestorableCoupleResponse)
@limiter.limit("20/minute")
async def decline_restore_request(
    request: Request,
    payload: RestoreRequestAnswer,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> RestorableCoupleResponse:
    result = await run_in_threadpool(store.decline_restore_request, user_id, str(payload.archived_couple_id))
    return RestorableCoupleResponse.model_validate(result)


@router.delete("/couple/restore-requests", response_model=RestorableCoupleResponse)
@limiter.limit("20/minute")
async def cancel_restore_request(
    request: Request,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> RestorableCoupleResponse:
    return RestorableCoupleResponse.model_validate(await run_in_threadpool(store.cancel_restore_request, user_id))
