from __future__ import annotations

from fastapi import Header

from app.core.security import resolve_current_user_id
from app.services.store import StoreProtocol, get_store


def get_current_user_id(
    authorization: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> str:
    return resolve_current_user_id(authorization, x_user_id)


def get_data_store() -> StoreProtocol:
    return get_store()
