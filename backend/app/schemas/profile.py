from __future__ import annotations

import re
import zoneinfo
from datetime import datetime

from pydantic import UUID4, EmailStr, Field, field_validator

from app.schemas.common import APIModel, AuthMode
from app.services.auth import PASSWORD_MIN_LENGTH

# B-031: avatar_url imzalı depolama bağlantısı veya https adresi olabilir. HttpUrl yerine
# desen kullanıyoruz çünkü tarihsel olarak relative (proxy) URL'leri kabul ettik;
# defansif minimum: scheme + host benzeri yapı zorunlu.
_AVATAR_URL_REGEX = re.compile(r"^https?://[^\s<>\"]+$")


class RegisterRequest(APIModel):
    email: EmailStr
    password: str = Field(min_length=PASSWORD_MIN_LENGTH, max_length=72)
    full_name: str | None = Field(default=None, max_length=120)


class LoginRequest(APIModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=72)


class RefreshRequest(APIModel):
    refresh_token: str = Field(min_length=1, max_length=512)


class LogoutRequest(APIModel):
    refresh_token: str | None = Field(default=None, max_length=512)
    all_sessions: bool = False


class ForgotPasswordRequest(APIModel):
    email: EmailStr


class ResetPasswordRequest(APIModel):
    token: str = Field(min_length=1, max_length=512)
    password: str = Field(min_length=PASSWORD_MIN_LENGTH, max_length=72)


class VerifyEmailRequest(APIModel):
    token: str = Field(min_length=1, max_length=512)


class ChangePasswordRequest(APIModel):
    current_password: str = Field(min_length=1, max_length=72)
    new_password: str = Field(min_length=PASSWORD_MIN_LENGTH, max_length=72)


class ClaimByDeviceRequest(APIModel):
    """Cihazın kayıtlı bildirim jetonuyla hesap sahiplenme talebi."""

    device_token: str = Field(min_length=10, max_length=500)


class ClaimChallengeResponse(APIModel):
    """Sahiplenme ekranının gösterdiği bilgi.

    E-posta maskelenir: cihaz kaydı kullanıcının kim olduğunu kanıtlar ama
    yanıt yine de tam adresi ekrana basmaz.
    """

    claim_token: str
    masked_email: str
    full_name: str | None = None
    expires_in: int


class ClaimCompleteRequest(APIModel):
    claim_token: str = Field(min_length=1, max_length=512)
    password: str = Field(min_length=PASSWORD_MIN_LENGTH, max_length=72)


class SessionInfoResponse(APIModel):
    """Geçerli oturumun bilgisi; anahtar (token) taşımaz."""

    user_id: UUID4
    email: str | None = None
    profile_completed: bool
    created_at: datetime
    auth_mode: AuthMode = "password"
    email_verified: bool = False
    #: Sunucu e-posta doğrulaması zorunlu tutuyor mu? İstemci, kayıt sonrası
    #: "posta kutunu kontrol et" mesajını buna bakarak gösterir.
    verification_required: bool = False


class SessionResponse(SessionInfoResponse):
    """Giriş / kayıt / yenileme yanıtı.

    `access_token` her istekte `Authorization: Bearer` ile gönderilir;
    `refresh_token` yalnızca `/auth/refresh` çağrısında kullanılır ve her
    kullanımda yenisiyle değiştirilir.
    """

    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int


class MessageResponse(APIModel):
    message: str


class ProfileResponse(APIModel):
    id: UUID4
    email: str | None = None
    full_name: str | None = None
    avatar_url: str | None = None
    timezone: str = "Europe/Istanbul"
    notification_enabled: bool = True
    notify_nostalgia: bool = True
    notify_capsules: bool = True
    notify_memory_activity: bool = True
    notify_bucket_activity: bool = True
    created_at: datetime
    updated_at: datetime


class PublicCoupleMember(APIModel):
    """D-007 — Partner görünümü için kısıtlanmış profil projeksiyonu.

    `CoupleResponse.members` ve `RestorableCoupleResponse.partner` alanlarında
    kullanılır. `email`, `notify_*` ve diğer hassas alanlar DAHIL EDİLMEZ
    (KVKK + privacy). Kullanıcı kendi private bilgisini `/me` üzerinden alır.
    """

    id: UUID4
    full_name: str | None = None
    avatar_url: str | None = None
    # Partner saat dilimi UX (countdown saatleri vs.) için faydalı, hassas değil.
    timezone: str | None = None
    # couple_members.joined_at: bu üyenin couple'a katıldığı an. Profile.created_at
    # (hesap yaratımı) değildir — sadece couple bağlamı.
    joined_at: datetime | None = None


class ProfileUpdateRequest(APIModel):
    full_name: str | None = Field(default=None, max_length=120)
    avatar_url: str | None = Field(default=None, max_length=500)
    timezone: str | None = Field(default=None, max_length=64)

    @field_validator("avatar_url")
    @classmethod
    def _validate_avatar_url(cls, v: str | None) -> str | None:
        # B-031: max_length tek başına yetersiz; "rm -rf /" gibi serbest text
        # mobil tarafından img src olarak kullanılırsa hata fırlatır. http(s)://
        # şemasına sahip URL'leri ve None (temizle) işlemini kabul eder.
        if v is None:
            return None
        if not _AVATAR_URL_REGEX.match(v):
            raise ValueError("Geçersiz profil resmi adresi.")
        return v
    notification_enabled: bool | None = None
    notify_nostalgia: bool | None = None
    notify_capsules: bool | None = None
    notify_memory_activity: bool | None = None
    notify_bucket_activity: bool | None = None

    @field_validator("timezone")
    @classmethod
    def _validate_timezone_iana(cls, v: str | None) -> str | None:
        # F1: max_length tek başına yetersiz; "Foo/Bar" gibi serbest text
        # client tarafından her countdown/render'ı bozar. IANA tzdb whitelist'i
        # ZoneInfo lookup ile doğrulanır.
        if v is None:
            return None
        try:
            zoneinfo.ZoneInfo(v)
        except zoneinfo.ZoneInfoNotFoundError as exc:
            raise ValueError("Geçersiz zaman dilimi.") from exc
        return v


class DeviceTokenRequest(APIModel):
    # S-013: Expo veya FCM/APNS token formatına uyan whitelist.
    # - ExponentPushToken[xxx]
    # - FCM/APNS hex/base64 stiline yakın 20+ karakter alfanumerik (`:`, `_`, `-` dahil)
    token: str = Field(
        ...,
        min_length=16,
        max_length=500,
        pattern=r"^(ExponentPushToken\[[A-Za-z0-9_\-]+\]|[A-Za-z0-9:_\-]{20,500})$",
    )
    platform: str = Field(..., pattern="^(ios|android|web)$")
    app_version: str | None = Field(default=None, max_length=32)


class DeviceTokenResponse(APIModel):
    id: UUID4
    token: str
    platform: str
    app_version: str | None = None
    created_at: datetime
