from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from pydantic import UUID4

from app.api.deps import get_current_user_id, get_data_store
from app.schemas.common import MessageResponse
from app.schemas.engagement import (
    BucketListCompleteRequest,
    BucketListItemCreateRequest,
    BucketListItemResponse,
    BucketListItemUpdateRequest,
    DashboardResponse,
    FutureCapsuleCreateRequest,
    FutureCapsuleResponse,
    FutureCapsuleUpdateRequest,
    NudgeResponse,
    SpecialDateCreateRequest,
    SpecialDateResponse,
    SpecialDateUpdateRequest,
)
from app.services.notifications import dispatch_push_notification
from app.services.store import StoreProtocol

router = APIRouter(tags=["engagement"])


@router.get("/bucket-list", response_model=list[BucketListItemResponse])
async def list_bucket_items(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> list[BucketListItemResponse]:
    return [
        BucketListItemResponse.model_validate(item)
        for item in store.list_bucket_items(user_id, limit=limit, offset=offset)
    ]


@router.post("/bucket-list", response_model=BucketListItemResponse)
async def create_bucket_item(
    background_tasks: BackgroundTasks,
    payload: BucketListItemCreateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> BucketListItemResponse:
    item = store.create_bucket_item(user_id, payload.model_dump())
    if item.get("_notification"):
        background_tasks.add_task(dispatch_push_notification, store, item["_notification"])
    return BucketListItemResponse.model_validate(item)


@router.patch("/bucket-list/{item_id}", response_model=BucketListItemResponse)
async def update_bucket_item(
    item_id: UUID4,
    payload: BucketListItemUpdateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> BucketListItemResponse:
    return BucketListItemResponse.model_validate(
        store.update_bucket_item(user_id, str(item_id), payload.model_dump(exclude_unset=True))
    )


@router.delete("/bucket-list/{item_id}", response_model=MessageResponse)
async def delete_bucket_item(
    item_id: UUID4,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MessageResponse:
    store.delete_bucket_item(user_id, str(item_id))
    return MessageResponse(message="Bucket item deleted.")


@router.post("/bucket-list/{item_id}/complete", response_model=BucketListItemResponse)
async def complete_bucket_item(
    item_id: UUID4,
    payload: BucketListCompleteRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> BucketListItemResponse:
    return BucketListItemResponse.model_validate(
        store.complete_bucket_item(user_id, str(item_id), str(payload.proof_memory_id))
    )


@router.post("/bucket-list/{item_id}/uncomplete", response_model=BucketListItemResponse)
async def uncomplete_bucket_item(
    item_id: UUID4,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> BucketListItemResponse:
    return BucketListItemResponse.model_validate(store.uncomplete_bucket_item(user_id, str(item_id)))


@router.post("/bucket-list/{item_id}/archive", response_model=BucketListItemResponse)
async def archive_bucket_item(
    item_id: UUID4,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> BucketListItemResponse:
    return BucketListItemResponse.model_validate(store.archive_bucket_item(user_id, str(item_id)))


@router.post("/bucket-list/{item_id}/unarchive", response_model=BucketListItemResponse)
async def unarchive_bucket_item(
    item_id: UUID4,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> BucketListItemResponse:
    return BucketListItemResponse.model_validate(store.unarchive_bucket_item(user_id, str(item_id)))


@router.get("/dashboard", response_model=DashboardResponse)
async def get_dashboard(
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> DashboardResponse:
    return DashboardResponse.model_validate(store.build_dashboard(user_id))


@router.get("/special-dates", response_model=list[SpecialDateResponse])
async def list_special_dates(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> list[SpecialDateResponse]:
    return [
        SpecialDateResponse.model_validate(item)
        for item in store.list_special_dates(user_id, limit=limit, offset=offset)
    ]


@router.post("/special-dates", response_model=SpecialDateResponse)
async def create_special_date(
    payload: SpecialDateCreateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> SpecialDateResponse:
    return SpecialDateResponse.model_validate(store.create_special_date(user_id, payload.model_dump()))


@router.patch("/special-dates/{date_id}", response_model=SpecialDateResponse)
async def update_special_date(
    date_id: UUID4,
    payload: SpecialDateUpdateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> SpecialDateResponse:
    return SpecialDateResponse.model_validate(
        store.update_special_date(user_id, str(date_id), payload.model_dump(exclude_unset=True))
    )


@router.delete("/special-dates/{date_id}", response_model=MessageResponse)
async def delete_special_date(
    date_id: UUID4,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MessageResponse:
    store.delete_special_date(user_id, str(date_id))
    return MessageResponse(message="Special date deleted.")


@router.post("/future-capsules", response_model=FutureCapsuleResponse)
async def create_future_capsule(
    background_tasks: BackgroundTasks,
    payload: FutureCapsuleCreateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> FutureCapsuleResponse:
    capsule = store.create_future_capsule(user_id, payload.model_dump())
    if capsule.get("_notification"):
        background_tasks.add_task(dispatch_push_notification, store, capsule["_notification"])
    return FutureCapsuleResponse.model_validate(capsule)


@router.get("/future-capsules", response_model=list[FutureCapsuleResponse])
async def list_future_capsules(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> list[FutureCapsuleResponse]:
    return [
        FutureCapsuleResponse.model_validate(item)
        for item in store.list_future_capsules(user_id, limit=limit, offset=offset)
    ]


@router.post("/future-capsules/{capsule_id}/unlock", response_model=FutureCapsuleResponse)
async def unlock_future_capsule(
    capsule_id: UUID4,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> FutureCapsuleResponse:
    return FutureCapsuleResponse.model_validate(store.unlock_future_capsule(user_id, str(capsule_id)))


@router.patch("/future-capsules/{capsule_id}", response_model=FutureCapsuleResponse)
async def update_future_capsule(
    capsule_id: UUID4,
    payload: FutureCapsuleUpdateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> FutureCapsuleResponse:
    """C4 — Sadece locked kapsül düzenlenir. Açılmış / açılmaya hazır → 409."""
    return FutureCapsuleResponse.model_validate(
        store.update_future_capsule(
            user_id, str(capsule_id), payload.model_dump(exclude_unset=True)
        )
    )


@router.delete("/future-capsules/{capsule_id}", response_model=MessageResponse)
async def delete_future_capsule(
    capsule_id: UUID4,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MessageResponse:
    """C4 — Sadece locked kapsül silinir. Açılmış / açılmaya hazır → 409."""
    store.delete_future_capsule(user_id, str(capsule_id))
    return MessageResponse(message="Kapsül silindi.")


@router.post("/nudges/think-of-you", response_model=NudgeResponse)
async def send_think_of_you_nudge(
    background_tasks: BackgroundTasks,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> NudgeResponse:
    nudge = store.create_nudge(user_id)
    background_tasks.add_task(dispatch_push_notification, store, nudge)
    return NudgeResponse.model_validate(nudge)
