from __future__ import annotations

from datetime import date, datetime

from pydantic import Field

from app.schemas.common import APIModel, CoupleStatus
from app.schemas.profile import ProfileResponse


class PairInviteResponse(APIModel):
    id: str
    code: str
    expires_at: datetime
    created_at: datetime


class PairInviteRedeemRequest(APIModel):
    code: str = Field(..., min_length=6, max_length=12)


class CoupleResponse(APIModel):
    id: str
    status: CoupleStatus
    relationship_start_date: date | None = None
    anniversary_date: date | None = None
    members: list[ProfileResponse]
    created_at: datetime
    updated_at: datetime


class CoupleUpdateRequest(APIModel):
    relationship_start_date: date | None = None
    anniversary_date: date | None = None

