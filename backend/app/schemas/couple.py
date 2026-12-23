from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import UUID4, EmailStr, Field, field_validator

from app.schemas.common import APIModel, CoupleStatus, RestoreRequestDirection, RestoreRequestStatus
from app.schemas.profile import PublicCoupleMember

RestorableReason = Literal["no_archived_couple", "partner_re_paired", "self_re_paired"]


class PairInviteCreateRequest(APIModel):
    invitee_email: EmailStr = Field(..., max_length=320)
    # B-021 / S-018: solo dönemde oluşturulan kişisel anıların yeni couple'a
    # iliştirilmesi opt-in. Default False — davet sahibi explicit olarak
    # onaylamadıkça redeem sırasında anılar kişisel kalır.
    attach_existing_memories: bool = False


class PairInviteResponse(APIModel):
    id: UUID4
    code: str
    invitee_email: str | None = None
    attach_existing_memories: bool = False
    expires_at: datetime
    created_at: datetime


class PairInviteRedeemRequest(APIModel):
    # S-005: Davet kodu 10 karakter alfanumerik (upper). 36^10 ≈ 3.6e15 olasılık;
    # 6 karakter (2.1e9) brute-force'a açıktı. PostgREST eq.{code} filtresine
    # güvenle aktarılır.
    code: str = Field(..., min_length=10, max_length=10, pattern=r"^[A-Z0-9]{10}$")


class PairInviteRecoverRequest(APIModel):
    email: EmailStr = Field(..., max_length=320)


class PairInviteRecoverResponse(APIModel):
    code: str
    expires_at: datetime


class CoupleResponse(APIModel):
    id: UUID4
    status: CoupleStatus
    relationship_start_date: date | None = None
    # D-007: Partner profili `PublicCoupleMember` projeksiyonuyla döner — email,
    # notify_* gibi hassas alanlar response'a sızmaz. Kullanıcı kendi private
    # alanlarını `/me` üzerinden alır.
    members: list[PublicCoupleMember]
    created_at: datetime
    updated_at: datetime


class CoupleUpdateRequest(APIModel):
    relationship_start_date: date | None = None
    # Sadece "archived" değerine geçişe izin verilir. Mobil "Bağlantıyı Kes" akışı.
    status: Literal["archived"] | None = None

    @field_validator("relationship_start_date")
    @classmethod
    def _start_date_not_in_future(cls, v: date | None) -> date | None:
        # B-005: İlişki başlangıç tarihi geleceğe konumlandırılamaz.
        if v is not None and v > date.today():
            raise ValueError("İlişki başlangıç tarihi gelecekte olamaz.")
        return v


class RestoreRequestAnswer(APIModel):
    """Kabul/ret: kullanıcının ekranda gördüğü isteğin çifti."""

    archived_couple_id: UUID4


class RestoreRequestResponse(APIModel):
    direction: RestoreRequestDirection
    status: RestoreRequestStatus
    created_at: datetime
    expires_at: datetime
    # Yalnızca `declined` durumunda dolu: yeniden istek gönderilebilecek an.
    retry_after: datetime | None = None


class RestorableCoupleResponse(APIModel):
    restorable: bool
    archived_couple_id: UUID4 | None = None
    # D-007: Ex-partner profili `PublicCoupleMember` projeksiyonuyla döner.
    partner: PublicCoupleMember | None = None
    archived_at: datetime | None = None
    reason: RestorableReason | None = None
    # Karşı tarafın hesabı duruyorsa bağlantı yalnızca onun onayıyla geri açılır.
    requires_consent: bool = False
    request: RestoreRequestResponse | None = None

