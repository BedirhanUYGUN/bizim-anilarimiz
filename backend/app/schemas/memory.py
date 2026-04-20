from __future__ import annotations

from datetime import datetime

from pydantic import Field

from app.schemas.common import APIModel, MediaType


class MemoryMediaInput(APIModel):
    storage_path: str = Field(..., max_length=500)
    media_type: MediaType
    thumbnail_path: str | None = Field(default=None, max_length=500)


class MemoryCommentCreateRequest(APIModel):
    body: str = Field(..., min_length=1, max_length=1000)


class MemoryMediaAppendRequest(APIModel):
    media: list[MemoryMediaInput] = Field(..., min_length=1, max_length=10)


class MemoryCreateRequest(APIModel):
    text: str | None = Field(default=None, max_length=5000)
    happened_at: datetime | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    media: list[MemoryMediaInput] = Field(default_factory=list)


class MemoryMediaResponse(APIModel):
    id: str
    storage_path: str
    media_type: MediaType
    thumbnail_path: str | None = None
    url: str | None = None
    thumbnail_url: str | None = None
    created_at: datetime


class MemoryCommentResponse(APIModel):
    id: str
    memory_id: str
    author_id: str
    body: str
    created_at: datetime


class MemoryResponse(APIModel):
    id: str
    couple_id: str
    author_id: str
    text: str | None = None
    happened_at: datetime
    latitude: float | None = None
    longitude: float | None = None
    media: list[MemoryMediaResponse]
    comments: list[MemoryCommentResponse]
    created_at: datetime
    updated_at: datetime


class MemoryMapPoint(APIModel):
    memory_id: str
    latitude: float
    longitude: float
    caption: str | None = None
    happened_at: datetime


class UploadPresignRequest(APIModel):
    file_name: str = Field(..., min_length=1, max_length=255)
    content_type: str = Field(..., min_length=3, max_length=100)
    content_length: int | None = Field(default=None, ge=1)
    folder: str = Field(default="memories", pattern="^(memories|avatars|capsules|bucket-proofs)$")


class UploadPresignResponse(APIModel):
    upload_url: str
    storage_path: str
    bucket: str | None = None
    token: str | None = None
    expires_in_seconds: int = 900
