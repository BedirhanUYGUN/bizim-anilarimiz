from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone

from pydantic import UUID4, ConfigDict, Field, field_validator, model_validator

from app.schemas.common import APIModel, MediaType

# S-007: file_name storage path'inde kullanılır. Karakter seti whitelist'i,
# baş/son nokta-tire yasağı ve `..` literal yasağı tek noktadan kontrol edilir.
# Store helper'ı (`_safe_file_name`) aynı kuralları defansif katman olarak tekrarlar.
_UPLOAD_FILE_NAME_REGEX = re.compile(r"^(?![.\-])[A-Za-z0-9._\-]{1,200}(?<![.\-])$")

# B-032: storage_path bucket scope'una ait olmalı — schema seviyesinde whitelist.
# Migration ve `ensure_memory_media_paths` zaten couple/owner scope kontrolü yapar;
# bu pattern path traversal ve yanlış bucket isimlerini erken yakalar.
_STORAGE_PATH_REGEX = re.compile(
    r"^(memories|avatars|capsules|bucket-proofs)/[A-Za-z0-9._\-/]+$"
)
# B-031: avatar_url imzalı depolama bağlantısı veya https adresi olabilir.
_AVATAR_URL_REGEX = re.compile(r"^https?://[^\s<>\"]+$")


# Allow a small clock-skew window so client/server timestamp drift does not
# accidentally reject a memory whose `happened_at` is "now" from the client.
_HAPPENED_AT_FUTURE_TOLERANCE = timedelta(minutes=5)
# B-004 sanity bound: 1900 öncesi anı mantıksal sınır dışı; tarih hatalı tipte
# kaydı (örn. yanlış format → unix epoch) erken yakalar.
_HAPPENED_AT_MIN = datetime(1900, 1, 1, tzinfo=timezone.utc)


def _reject_future_happened_at(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    now = datetime.now(timezone.utc)
    candidate = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if candidate - now > _HAPPENED_AT_FUTURE_TOLERANCE:
        raise ValueError("Anı tarihi gelecekte olamaz.")
    if candidate < _HAPPENED_AT_MIN:
        raise ValueError("Anı tarihi 1 Ocak 1900'den önce olamaz.")
    return value


class MemoryMediaInput(APIModel):
    # B-032: storage_path bucket prefix'i + güvenli karakter seti zorunlu.
    # `ensure_memory_media_paths` zaten couple/owner scope filtresini uygular;
    # bu pattern bucket adlarını ve traversal denemelerini erken yakalar.
    storage_path: str = Field(..., max_length=500)
    media_type: MediaType
    thumbnail_path: str | None = Field(default=None, max_length=500)

    @field_validator("storage_path")
    @classmethod
    def _validate_storage_path(cls, v: str) -> str:
        if ".." in v or not _STORAGE_PATH_REGEX.match(v):
            raise ValueError("Geçersiz depolama yolu.")
        return v

    @field_validator("thumbnail_path")
    @classmethod
    def _validate_thumbnail_path(cls, v: str | None) -> str | None:
        if v is None:
            return None
        if ".." in v or not _STORAGE_PATH_REGEX.match(v):
            raise ValueError("Geçersiz küçük resim yolu.")
        return v


class MemoryCommentCreateRequest(APIModel):
    body: str = Field(..., min_length=1, max_length=1000)


class MemoryMediaAppendRequest(APIModel):
    client_operation_id: UUID4 | None = None
    media: list[MemoryMediaInput] = Field(..., min_length=1, max_length=10)


class MemoryCreateRequest(APIModel):
    client_operation_id: UUID4 | None = None
    text: str | None = Field(default=None, max_length=5000)
    happened_at: datetime | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    # B-029: tek bir POST /memories çağrısında en fazla 10 medya kabul edilir
    # (MemoryMediaAppendRequest ile parite). Sonraki medyalar için
    # POST /memories/{id}/media append endpoint'i kullanılır.
    media: list[MemoryMediaInput] = Field(default_factory=list, max_length=10)

    @field_validator("happened_at")
    @classmethod
    def _no_future_happened_at(cls, v: datetime | None) -> datetime | None:
        return _reject_future_happened_at(v)


class MemoryUpdateRequest(APIModel):
    model_config = ConfigDict(from_attributes=True, extra="forbid")

    text: str | None = Field(default=None, max_length=2000)
    happened_at: datetime | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)

    @field_validator("text")
    @classmethod
    def _normalize_text(cls, v: str | None) -> str | None:
        if v is None:
            return None
        trimmed = v.strip()
        return trimmed or None

    @field_validator("happened_at")
    @classmethod
    def _no_future_happened_at(cls, v: datetime | None) -> datetime | None:
        return _reject_future_happened_at(v)

    @model_validator(mode="after")
    def _lat_lng_both_or_neither(self) -> "MemoryUpdateRequest":
        # PATCH semantiği: ikisi birlikte gönderilmeli ya da ikisi de gönderilmemeli.
        fields_set = self.model_fields_set
        if ("latitude" in fields_set) ^ ("longitude" in fields_set):
            raise ValueError("Enlem ve boylam birlikte güncellenmeli.")
        if "latitude" in fields_set and "longitude" in fields_set:
            if (self.latitude is None) != (self.longitude is None):
                raise ValueError("Enlem ve boylam birlikte verilmeli ya da ikisi de boş olmalı.")
        return self


class MemoryMediaResponse(APIModel):
    id: UUID4
    storage_path: str
    media_type: MediaType
    thumbnail_path: str | None = None
    url: str | None = None
    thumbnail_url: str | None = None
    created_at: datetime


class MemoryCommentResponse(APIModel):
    id: UUID4
    memory_id: UUID4
    author_id: UUID4
    body: str
    created_at: datetime


class MemoryResponse(APIModel):
    id: UUID4
    couple_id: UUID4 | None = None
    owner_id: UUID4 | None = None
    author_id: UUID4
    text: str | None = None
    happened_at: datetime
    latitude: float | None = None
    longitude: float | None = None
    media: list[MemoryMediaResponse]
    comments: list[MemoryCommentResponse]
    # Kullanıcının ayrıldığı bir bağlantıda eklediği anı: yalnız kendisi görür, salt okunur.
    archived: bool = False
    created_at: datetime
    updated_at: datetime


class MemoryMapPoint(APIModel):
    memory_id: UUID4
    latitude: float
    longitude: float
    caption: str | None = None
    happened_at: datetime


class UploadPresignRequest(APIModel):
    # S-007: file_name PostgREST storage path'inde kullanılır; sadece güvenli karakter
    # seti kabul edilir. Aksi halde traversal/injection riski.
    file_name: str = Field(..., min_length=1, max_length=200)
    content_type: str = Field(..., min_length=3, max_length=100)
    # B-036: client size validation bypass'ını kapat. content_length zorunlu —
    # route handler MAX_FILE_SIZE_BYTES kontrolünü yapar. Önceden default=None
    # ise client alanı atlayıp boyut limitini tamamen atlatabiliyordu.
    content_length: int = Field(..., ge=1)
    folder: str = Field(default="memories", pattern="^(memories|avatars|capsules|bucket-proofs)$")

    @field_validator("file_name")
    @classmethod
    def _validate_file_name(cls, v: str) -> str:
        if not _UPLOAD_FILE_NAME_REGEX.match(v) or ".." in v:
            raise ValueError("Geçersiz dosya adı.")
        return v


class UploadPresignResponse(APIModel):
    upload_url: str
    storage_path: str
    bucket: str | None = None
    token: str | None = None
    expires_in_seconds: int = 900
