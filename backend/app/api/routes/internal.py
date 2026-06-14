from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_data_store, require_internal_job_token
from app.services.notifications import dispatch_pending_notifications
from app.services.store import StoreProtocol

router = APIRouter(tags=["internal"])


@router.post(
    "/internal/notifications/dispatch",
    response_model=dict[str, int],
)
async def dispatch_notifications(
    _: None = Depends(require_internal_job_token),
    limit: int = Query(default=50, ge=1, le=500),
    store: StoreProtocol = Depends(get_data_store),
) -> dict[str, int]:
    return {"dispatched": dispatch_pending_notifications(store, limit=limit)}
