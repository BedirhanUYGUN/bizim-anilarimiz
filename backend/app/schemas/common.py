from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import UUID4, BaseModel, ConfigDict, Field

MediaType = Literal["photo", "video"]
MemoryMediaFilter = Literal["photo", "video", "note"]
BucketItemType = Literal["place", "activity"]
BucketItemStatus = Literal["planned", "completed", "archived"]
CoupleStatus = Literal["pending", "active", "archived"]
CapsuleStatus = Literal["locked", "available", "opened"]
NotificationType = Literal[
    "nostalgia",
    "think_of_you",
    "capsule",
    "capsule_available",
    "capsule_ready",
    "memory_activity",
    "bucket_activity",
]
SpecialDateCategory = Literal["anniversary", "birthday", "special"]
RestoreRequestDirection = Literal["incoming", "outgoing"]
RestoreRequestStatus = Literal["pending", "declined"]
AuthMode = Literal["password", "development-fallback"]


class APIModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class MessageResponse(APIModel):
    message: str


class PaginationQuery(APIModel):
    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0)


class RelationshipCounter(APIModel):
    years: int  # tam yıl (takvim bazlı)
    months: int  # tam yıllar çıkarıldıktan sonra kalan tam ay (0-11)
    days: int  # aylar da çıkarıldıktan sonra kalan gün
    total_days: int  # başlangıçtan bugüne toplam gün
    hours: int  # toplam saat


class CountdownCard(APIModel):
    title: str
    event_date: date
    days_until: int
    category: SpecialDateCategory
    # B3: anniversary/birthday için bir sonraki tekrar tarihi (recurring).
    # `special` kategorisinde tek seferlik olduğu için None.
    next_occurrence_date: date | None = None


class NotificationLogResponse(APIModel):
    id: UUID4
    type: NotificationType
    title: str
    body: str
    created_at: datetime
