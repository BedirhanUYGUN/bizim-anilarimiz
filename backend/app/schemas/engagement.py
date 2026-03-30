from __future__ import annotations

from datetime import date, datetime

from pydantic import Field

from app.schemas.common import (
    APIModel,
    BucketItemStatus,
    BucketItemType,
    CapsuleStatus,
    CountdownCard,
    NotificationLogResponse,
    RelationshipCounter,
)


class DailyQuestionTodayResponse(APIModel):
    instance_id: str
    prompt: str
    prompt_date: date
    answered_by_me: bool
    answered_by_partner: bool


class DailyQuestionAnswerRequest(APIModel):
    answer: str = Field(..., min_length=1, max_length=1500)


class DailyQuestionResultsResponse(APIModel):
    instance_id: str
    prompt: str
    reveal: bool
    my_answer: str | None = None
    partner_answer: str | None = None


class BucketListItemCreateRequest(APIModel):
    type: BucketItemType
    title: str = Field(..., min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    target_date: date | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class BucketListItemUpdateRequest(APIModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    target_date: date | None = None
    status: BucketItemStatus | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class BucketListCompleteRequest(APIModel):
    proof_memory_id: str = Field(..., min_length=10, max_length=100)


class BucketListItemResponse(APIModel):
    id: str
    couple_id: str
    type: BucketItemType
    title: str
    description: str | None = None
    target_date: date | None = None
    latitude: float | None = None
    longitude: float | None = None
    status: BucketItemStatus
    created_by: str
    proof_memory_id: str | None = None
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class SpecialDateCreateRequest(APIModel):
    title: str = Field(..., min_length=1, max_length=160)
    event_date: date
    category: str = Field(default="special", max_length=50)


class SpecialDateUpdateRequest(APIModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    event_date: date | None = None
    category: str | None = Field(default=None, max_length=50)


class SpecialDateResponse(APIModel):
    id: str
    title: str
    event_date: date
    category: str
    created_at: datetime


class DashboardResponse(APIModel):
    couple_id: str
    relationship_counter: RelationshipCounter | None = None
    next_countdowns: list[CountdownCard]
    last_memory_preview: str | None = None
    notifications: list[NotificationLogResponse]


class FutureCapsuleCreateRequest(APIModel):
    title: str = Field(..., min_length=1, max_length=160)
    encrypted_payload: str = Field(..., min_length=8)
    open_at: datetime
    media_path: str | None = Field(default=None, max_length=500)


class FutureCapsuleResponse(APIModel):
    id: str
    title: str
    open_at: datetime
    status: CapsuleStatus
    media_path: str | None = None
    unlocked_payload: str | None = None
    created_at: datetime


class NudgeResponse(APIModel):
    id: str
    type: str
    title: str
    body: str
    created_at: datetime

