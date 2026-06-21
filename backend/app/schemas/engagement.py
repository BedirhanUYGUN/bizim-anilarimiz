from __future__ import annotations

from datetime import date, datetime

from pydantic import UUID4, ConfigDict, Field, field_validator, model_validator

from app.schemas.common import (
    APIModel,
    BucketItemStatus,
    BucketItemType,
    CapsuleStatus,
    CountdownCard,
    NotificationLogResponse,
    RelationshipCounter,
    SpecialDateCategory,
)


class BucketListItemCreateRequest(APIModel):
    type: BucketItemType
    title: str = Field(..., min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    target_date: date | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)

    @field_validator("title")
    @classmethod
    def _trim_title(cls, v: str) -> str:
        trimmed = v.strip()
        if not trimmed:
            raise ValueError("Başlık boş olamaz.")
        return trimmed

    @field_validator("description")
    @classmethod
    def _trim_description(cls, v: str | None) -> str | None:
        if v is None:
            return None
        trimmed = v.strip()
        return trimmed or None

    @field_validator("target_date")
    @classmethod
    def _target_date_not_in_past(cls, v: date | None) -> date | None:
        # B-006: Hedef tarihinin geçmişte olması mantıksız ("yapacağız" hedefi).
        # Bugün dahildir (bugün yapma niyeti geçerli).
        if v is not None and v < date.today():
            raise ValueError("Hedef tarihi geçmişte olamaz.")
        return v

    @model_validator(mode="after")
    def _lat_lng_both_or_neither(self) -> "BucketListItemCreateRequest":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Enlem ve boylam birlikte verilmeli ya da ikisi de boş olmalı.")
        return self


class BucketListItemUpdateRequest(APIModel):
    # `extra="forbid"` ensures attempts to send disallowed fields (e.g. `status`) → 422.
    model_config = ConfigDict(from_attributes=True, extra="forbid")

    type: BucketItemType | None = None
    title: str | None = Field(default=None, min_length=1, max_length=160)
    description: str | None = Field(default=None, max_length=2000)
    target_date: date | None = None
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)

    @field_validator("title")
    @classmethod
    def _trim_title(cls, v: str | None) -> str | None:
        if v is None:
            return None
        trimmed = v.strip()
        if not trimmed:
            raise ValueError("Başlık boş olamaz.")
        return trimmed

    @field_validator("description")
    @classmethod
    def _trim_description(cls, v: str | None) -> str | None:
        if v is None:
            return None
        trimmed = v.strip()
        return trimmed or None

    @field_validator("target_date")
    @classmethod
    def _target_date_not_in_past(cls, v: date | None) -> date | None:
        # B-006: PATCH ile geçmiş target_date set edilemez. None (temizle) serbest.
        if v is not None and v < date.today():
            raise ValueError("Hedef tarihi geçmişte olamaz.")
        return v

    @model_validator(mode="after")
    def _lat_lng_both_or_neither(self) -> "BucketListItemUpdateRequest":
        # PATCH semantiği: ikisi birlikte gönderilmeli ya da ikisi de gönderilmemeli.
        fields_set = self.model_fields_set
        if ("latitude" in fields_set) ^ ("longitude" in fields_set):
            raise ValueError("Enlem ve boylam birlikte güncellenmeli.")
        if "latitude" in fields_set and "longitude" in fields_set:
            if (self.latitude is None) != (self.longitude is None):
                raise ValueError("Enlem ve boylam birlikte verilmeli ya da ikisi de boş olmalı.")
        return self


class BucketListCompleteRequest(APIModel):
    proof_memory_id: UUID4


class BucketListItemResponse(APIModel):
    id: UUID4
    couple_id: UUID4
    type: BucketItemType
    title: str
    description: str | None = None
    target_date: date | None = None
    latitude: float | None = None
    longitude: float | None = None
    status: BucketItemStatus
    created_by: UUID4
    proof_memory_id: UUID4 | None = None
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class SpecialDateCreateRequest(APIModel):
    title: str = Field(..., min_length=1, max_length=160)
    event_date: date
    category: SpecialDateCategory = "special"

    @model_validator(mode="after")
    def _validate_event_date_for_category(self) -> "SpecialDateCreateRequest":
        # B2: anniversary/birthday geçmişte yaşanan bir olayın yıl dönümüdür;
        # event_date bugün veya geçmişte olmalı. `special` tek seferlik tarih
        # olduğu için geleceğe ya da geçmişe konabilir.
        if self.category in ("anniversary", "birthday") and self.event_date > date.today():
            raise ValueError("Yıl dönümü ve doğum günü tarihi gelecekte olamaz.")
        return self


class SpecialDateUpdateRequest(APIModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    event_date: date | None = None
    category: SpecialDateCategory | None = None

    @model_validator(mode="after")
    def _validate_event_date_for_category(self) -> "SpecialDateUpdateRequest":
        # B2 (partial update): Aynı request'te hem category hem event_date
        # geliyorsa burada doğrula. Sadece event_date geliyorsa mevcut satırın
        # category'sini bilmediğimiz için kontrol store katmanında yapılır.
        if (
            self.category in ("anniversary", "birthday")
            and self.event_date is not None
            and self.event_date > date.today()
        ):
            raise ValueError("Yıl dönümü ve doğum günü tarihi gelecekte olamaz.")
        return self


class SpecialDateResponse(APIModel):
    id: UUID4
    title: str
    event_date: date
    category: SpecialDateCategory
    created_at: datetime


class DashboardResponse(APIModel):
    couple_id: UUID4 | None = None
    relationship_counter: RelationshipCounter | None = None
    next_countdowns: list[CountdownCard]
    last_memory_preview: str | None = None
    notifications: list[NotificationLogResponse]


class FutureCapsuleCreateRequest(APIModel):
    title: str = Field(..., min_length=1, max_length=160)
    # S-011: "encrypted_payload" yanıltıcı bir API yüzeyiydi (gerçek E2E şifreleme
    # yok). Surface'i sade "payload" olarak yeniden adlandırdık. DB kolon adı
    # `encrypted_payload` korunuyor; mapping store katmanında yapılır.
    payload: str = Field(..., min_length=8)
    # Kontrat (karar 2-3): kullanıcı yalnızca açılış GÜNÜNÜ seçer. Backend bu
    # günün oluşturanın `profiles.timezone`'undaki 00:00'ını UTC'ye çevirip
    # `timestamptz` saklar. "En erken yarın" min-date kuralı store katmanında
    # uygulanır (oluşturanın tz'sine bağlı olduğu için schema'da bilinemez).
    open_at: date
    media_path: str | None = Field(default=None, max_length=500)

    @field_validator("title")
    @classmethod
    def _trim_title(cls, v: str) -> str:
        trimmed = v.strip()
        if not trimmed:
            raise ValueError("Başlık boş olamaz.")
        return trimmed


class FutureCapsuleUpdateRequest(APIModel):
    # C4 — Kapsül düzenleme. `extra="forbid"`: status/payload gibi yetkisiz
    # alanları gönderme denemeleri 422'ye düşer (state machine ihlali).
    # `payload` (encrypted body) düzenlenmez — yanlış mesaj göndermek isteyen
    # kullanıcı kapsülü silip yeniden oluşturmalı.
    model_config = ConfigDict(from_attributes=True, extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=160)
    # Create ile parite: yalnızca gün; tz→UTC dönüşüm ve "en erken yarın" min-date
    # kuralı store katmanında uygulanır.
    open_at: date | None = None
    media_path: str | None = Field(default=None, max_length=500)

    @field_validator("title")
    @classmethod
    def _trim_title(cls, v: str | None) -> str | None:
        if v is None:
            return None
        trimmed = v.strip()
        if not trimmed:
            raise ValueError("Başlık boş olamaz.")
        return trimmed


class FutureCapsuleResponse(APIModel):
    id: UUID4
    # Kontrat karar 1: kilitli kapsülde viewer oluşturan değilse `title` ağ
    # seviyesinde de None döner. Bu nedenle nullable.
    title: str | None = None
    # Kontrat karar 1 için mobil tarafın "ben mi oluşturdum?" kararını verebilmesi
    # adına oluşturanın profil id'si yanıta eklenir.
    created_by_profile_id: UUID4
    open_at: datetime
    status: CapsuleStatus
    media_path: str | None = None
    # S-011: kilitliyken None, açıldığında string dolu.
    payload: str | None = None
    created_at: datetime


class NudgeResponse(APIModel):
    id: UUID4
    type: str
    title: str
    body: str
    created_at: datetime
