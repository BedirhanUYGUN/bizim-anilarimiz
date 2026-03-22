from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


MediaType = Literal["photo", "video"]
BucketItemType = Literal["place", "activity"]
BucketItemStatus = Literal["planned", "completed", "archived"]
CoupleStatus = Literal["pending", "active", "archived"]
CapsuleStatus = Literal["locked", "available", "opened"]
NotificationType = Literal["nostalgia", "think_of_you", "daily_question", "capsule"]


class APIModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class MessageResponse(APIModel):
    message: str


class PaginationQuery(APIModel):
    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0)


class RelationshipCounter(APIModel):
    years: int
    days: int
    hours: int


class CountdownCard(APIModel):
    title: str
    event_date: date
    days_until: int
    category: str


class NotificationLogResponse(APIModel):
    id: str
    type: NotificationType
    title: str
    body: str
    created_at: datetime

