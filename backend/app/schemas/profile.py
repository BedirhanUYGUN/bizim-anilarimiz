from __future__ import annotations

from datetime import datetime

from pydantic import Field

from app.schemas.common import APIModel


class SupabaseSessionRequest(APIModel):
    access_token: str | None = None
    user_id: str | None = None
    email: str | None = None
    full_name: str | None = None


class SessionResponse(APIModel):
    user_id: str
    email: str | None = None
    profile_completed: bool
    created_at: datetime
    auth_mode: str = "development-fallback"


class ProfileResponse(APIModel):
    id: str
    email: str | None = None
    full_name: str | None = None
    avatar_url: str | None = None
    timezone: str = "Europe/Istanbul"
    notification_enabled: bool = True
    created_at: datetime
    updated_at: datetime


class ProfileUpdateRequest(APIModel):
    full_name: str | None = Field(default=None, max_length=120)
    avatar_url: str | None = Field(default=None, max_length=500)
    timezone: str | None = Field(default=None, max_length=64)
    notification_enabled: bool | None = None


class DeviceTokenRequest(APIModel):
    token: str = Field(..., min_length=16, max_length=500)
    platform: str = Field(..., pattern="^(ios|android|web)$")
    app_version: str | None = Field(default=None, max_length=32)


class DeviceTokenResponse(APIModel):
    id: str
    token: str
    platform: str
    app_version: str | None = None
    created_at: datetime
