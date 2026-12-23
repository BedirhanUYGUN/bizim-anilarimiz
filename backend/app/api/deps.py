from __future__ import annotations

from secrets import compare_digest

from fastapi import Depends, Header, HTTPException, status

from app.core.config import get_settings
from app.core.security import resolve_current_user_id
from app.services.mail import Mailer
from app.services.store import StoreProtocol, get_store


def get_data_store() -> StoreProtocol:
    return get_store()


def get_mailer() -> Mailer:
    return Mailer(get_settings())


def get_current_user_id(
    authorization: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
    store: StoreProtocol = Depends(get_data_store),
) -> str:
    return resolve_current_user_id(authorization, x_user_id, store)


def require_internal_job_token(
    x_internal_job_token: str | None = Header(default=None),
) -> None:
    expected_token = get_settings().internal_job_token
    if not expected_token:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Internal job token is not configured.",
        )
    if not x_internal_job_token or not compare_digest(x_internal_job_token, expected_token):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Internal job token is invalid.",
        )
