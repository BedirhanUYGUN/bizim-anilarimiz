from __future__ import annotations

import calendar
import secrets
import string
import threading
from copy import deepcopy
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any, Protocol
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException

from app.core.config import get_settings
from app.core.observability import trace_public_methods
from app.schemas.common import CountdownCard, MemoryMediaFilter, RelationshipCounter
from app.services.memory_operations import (
    archived_memory_error,
    memory_request_hash,
    new_memory_media,
    proof_memory_error,
)
from app.services.restore_requests import (
    RESTORE_REQUEST_TTL,
    ensure_restore_request_allowed,
    pending_restore_request,
    restore_consent_not_needed_error,
    restore_consent_required_error,
    restore_request_not_found_error,
    restore_request_stale_error,
    restore_request_view,
)
from app.services.storage import avatar_storage_path, storage_object_id

# S-005: 10 karakter, üst-case alfanumerik. 36^10 ≈ 3.6e15 — slowapi 5/min
# brute-force koruması ile birlikte enumeration pratik dışı.
_INVITE_CODE_LENGTH = 10
_INVITE_CODE_ALPHABET = string.ascii_uppercase + string.digits


def generate_invite_code() -> str:
    return "".join(secrets.choice(_INVITE_CODE_ALPHABET) for _ in range(_INVITE_CODE_LENGTH))


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def generate_id() -> str:
    return str(uuid4())


def normalize_memory_search(value: str | None) -> str:
    """Match PostgreSQL's Turkish I mapping without locale-dependent client state."""
    return (value or "").strip().translate(str.maketrans({"I": "ı", "İ": "i"})).lower()


# Kontrat karar 2-3: kapsül açılış zamanı, seçilen GÜNÜN oluşturanın
# `profiles.timezone`'undaki 00:00'ı; backend bunu UTC'ye çevirip saklar.
# Min tarih: en erken yarın (oluşturanın tz'sinde). "En az 1 saat ileride"
# eski kuralı kalkar. Geçersiz/boş tz değerleri için Europe/Istanbul fallback.
_CAPSULE_DEFAULT_TIMEZONE = "Europe/Istanbul"


def _resolve_timezone(timezone_name: str | None) -> ZoneInfo:
    """Oluşturanın tz adını ZoneInfo'ya çevirir; geçersizse Istanbul fallback."""
    if timezone_name:
        try:
            return ZoneInfo(timezone_name)
        except (ZoneInfoNotFoundError, ValueError):
            pass
    return ZoneInfo(_CAPSULE_DEFAULT_TIMEZONE)


def capsule_open_at_utc(open_date: date, creator_timezone: str | None) -> datetime:
    """Seçilen günün, oluşturanın tz'sindeki 00:00'ını UTC datetime'a çevirir.

    Örn. 2026-06-21 + Europe/Istanbul (UTC+3) → 2026-06-20T21:00:00+00:00.
    """
    tz = _resolve_timezone(creator_timezone)
    local_midnight = datetime.combine(open_date, time.min, tzinfo=tz)
    return local_midnight.astimezone(timezone.utc)


def capsule_min_open_date(creator_timezone: str | None) -> date:
    """En erken seçilebilecek açılış günü: oluşturanın tz'sinde yarın."""
    tz = _resolve_timezone(creator_timezone)
    today_local = datetime.now(tz).date()
    return today_local + timedelta(days=1)


def normalize_capsule_open_at(open_at_value: Any, creator_timezone: str | None) -> datetime:
    """Gelen `open_at` değerini saklanacak UTC datetime'a çevirir + min-date kontrolü.

    Route katmanı `date` gönderir (kontrat); bu değer oluşturanın tz'sindeki
    00:00 alınarak UTC'ye çevrilir. "En erken yarın" kuralı ihlal edilirse 400.
    `datetime` gelirse (doğrudan store çağrıları / geriye dönük uyum) tarih
    bileşeni alınıp aynı kural uygulanır.
    """
    if isinstance(open_at_value, datetime):
        open_date = open_at_value.date()
    elif isinstance(open_at_value, date):
        open_date = open_at_value
    else:
        raise HTTPException(status_code=400, detail="Geçersiz açılış tarihi.")
    if open_date < capsule_min_open_date(creator_timezone):
        raise HTTPException(
            status_code=400, detail="Kapsül en erken yarın açılacak şekilde ayarlanmalı."
        )
    return capsule_open_at_utc(open_date, creator_timezone)


NOTIFICATION_PREFERENCE_DEFAULTS: dict[str, bool] = {
    "notify_nostalgia": True,
    "notify_capsules": True,
    "notify_memory_activity": True,
    "notify_bucket_activity": True,
}


def public_member_view(
    profile: dict[str, Any] | None, joined_at: Any = None
) -> dict[str, Any] | None:
    """D-007 — Partner görünümü için profil projeksiyonu.

    `CoupleResponse.members` ve `RestorableCoupleResponse.partner` için kullanılır.
    `email`, `notify_*`, `notification_enabled`, profile timestamp'leri bilerek
    DIŞARI çıkarılır — saldırı yüzeyi azalır, KVKK uyumu sağlanır.

    Pydantic `PublicCoupleMember` zaten extra alanları bırakır; bu helper
    store seviyesinde de simetri kurar (log/debug çıktılarında, store doğrudan
    çağrıldığı testlerde private alanlar görünmesin).
    """
    if profile is None:
        return None
    return {
        "id": profile.get("id"),
        "full_name": profile.get("full_name"),
        "avatar_url": profile.get("avatar_url"),
        "timezone": profile.get("timezone"),
        "joined_at": joined_at,
    }


# F2: Pydantic ProfileUpdateRequest extra=allow değil; ama doğrudan store
# çağrılarına (ör. test, BackgroundTask) defansif ikinci katman: email/created_at
# gibi sistem alanları PATCH payload'ından dışlanır.
_ALLOWED_PROFILE_UPDATE_KEYS = {
    "full_name",
    "avatar_url",
    "timezone",
    "notification_enabled",
    "notify_nostalgia",
    "notify_capsules",
    "notify_memory_activity",
    "notify_bucket_activity",
}


# B-011: per-memory toplam media count limiti. MemoryCreateRequest.media (10) +
# MemoryMediaAppendRequest.media (10) ile birlikte: tek anı en fazla 30 medya.
MEMORY_MEDIA_MAX_TOTAL = 30

# B-012: per-memory hourly comment cap. Saatlik 50'yi aşan yorumlar 429 ile
# reddedilir. Spam/troll davranışını sınırlar; couple üyeliği zaten erişimi
# sınırladığı için pratikte düşük etki ama kötüye kullanım için savunma.
MEMORY_COMMENT_HOURLY_CAP = 50

# B-026 / G1: think_of_you spam koruması.
NUDGE_PER_SENDER_PER_MINUTE_CAP = 5
NUDGE_PER_COUPLE_PER_MINUTE_CAP = 10
NUDGE_DAILY_CAP_PER_COUPLE = 50


# Bilet süresi kadar: bu sürede tamamlanmayan yükleme kotadan düşülmez.
UPLOAD_RESERVATION_TTL = timedelta(minutes=15)


def ensure_storage_quota(quota_mb: int, used_bytes: int, incoming_bytes: int) -> None:
    """Kişi başına depolama kotası; 0 sınırsız demektir."""
    quota_bytes = quota_mb * 1024 * 1024
    if quota_bytes > 0 and used_bytes + incoming_bytes > quota_bytes:
        raise HTTPException(
            status_code=413,
            detail="Depolama alanın doldu. Yer açmak için eski anılarından bazılarını silebilirsin.",
        )


def upload_not_reserved_error() -> HTTPException:
    """Ayırması silinmiş (ör. anısı silinmiş) bilet yeniden kullanılamaz."""
    return HTTPException(status_code=403, detail="Bağlantı geçersiz ya da süresi dolmuş.")


def relationship_breakdown(start_date: date, now_date: date) -> tuple[int, int, int]:
    """Takvim bazlı (tam yıl, kalan tam ay, kalan gün) ayrıştırması — ek bağımlılık yok.

    Manuel borç mantığı: gün < başlangıç günü ise önceki ayın uzunluğu kadar gün
    borç alınır; başlangıç günü önceki ayda yoksa (29/30/31) borç başlangıç gününe
    clamp'lenir — aksi halde gün negatife düşerdi. Ay (gün borcundan sonra)
    negatife düşerse yıldan 12 ay borç alınır. B-033'teki leap-year duyarlı tam
    yıl semantiği korunur. Sonuçlar `dateutil.relativedelta` ile büyük ölçüde
    aynıdır; ay sonu başlangıçlarının clamp'lendiği bazı sınır günlerinde küçük
    farklar olabilir, her durumda 0 <= gün < 31 ve 0 <= ay < 12 garanti edilir.
    """
    if now_date < start_date:
        return 0, 0, 0
    years = now_date.year - start_date.year
    months = now_date.month - start_date.month
    days = now_date.day - start_date.day
    if days < 0:
        prev_year, prev_month = now_date.year, now_date.month - 1
        if prev_month == 0:
            prev_year, prev_month = prev_year - 1, 12
        days += max(calendar.monthrange(prev_year, prev_month)[1], start_date.day)
        months -= 1
    if months < 0:
        months += 12
        years -= 1
    return years, months, days


def relationship_years(start_date: date, now_date: date) -> int:
    """B-033 — Tam yıl sayısı, leap year duyarlı.

    `delta.days // 365` artık yıllarda 1 günü yutar; takvim bazlı ayrıştırmanın
    yıl bileşeni kullanılır (tek kaynak: `relationship_breakdown`).
    """
    return relationship_breakdown(start_date, now_date)[0]


def build_relationship_counter(start_date: date, now: datetime) -> RelationshipCounter:
    """Dashboard ilişki sayacı — InMemoryStore ve DatabaseStore ortak kullanır.

    `total_days` başlangıçtan bugüne toplam gün (eski `days` semantiği),
    `days` ise yıl/ay çıkarıldıktan sonra kalan gün. `hours` davranışı korunur.
    """
    delta = now - datetime.combine(start_date, datetime.min.time(), tzinfo=timezone.utc)
    years, months, days = relationship_breakdown(start_date, now.date())
    return RelationshipCounter(
        years=years,
        months=months,
        days=days,
        total_days=delta.days,
        hours=int(delta.total_seconds() // 3600),
    )


# B-014: Bucket item PATCH yüzeyi için merkezi whitelist. status (state-machine
# transition) PATCH'ten hariç; bucket_list/{id}/complete|archive|... ayrı yüzeylerden
# yönetilir. Future-proof: yeni alan eklenirken hem InMemoryStore hem DatabaseStore
# tek noktadan güncellenir.
_ALLOWED_BUCKET_UPDATE_FIELDS = {
    "type",
    "title",
    "description",
    "target_date",
    "latitude",
    "longitude",
}
# title/type için None = "değiştirme" (zorunlu alanlar). Diğerleri explicit-null
# ile temizlenebilir.
_BUCKET_UPDATE_REQUIRED_FIELDS = {"type", "title"}


def _next_recurrence(event_date: date, today: date) -> date:
    """Bir (ay, gün) çiftinin bugünden veya sonrasından ilk geleceğini bulur.

    Şubat 29 doğan biri için: artık olmayan yıllarda Şubat 28'e düşürülür.
    Bu davranış kullanıcının yıl içinde her zaman bir tarih görmesini sağlar;
    aksi halde 4 yılda bir görünür olurdu. Genel takvim/countdown uygulama
    konvansiyonu ile uyumlu.
    """

    def _shift_to_year(year: int) -> date:
        month, day = event_date.month, event_date.day
        if month == 2 and day == 29:
            try:
                return date(year, 2, 29)
            except ValueError:
                return date(year, 2, 28)
        return date(year, month, day)

    candidate = _shift_to_year(today.year)
    if candidate < today:
        candidate = _shift_to_year(today.year + 1)
    return candidate


def compute_countdown(special_date: dict[str, Any], today: date) -> dict[str, Any] | None:
    """CountdownCard payload üretir; geçmişte kalmış `special` ise None döner."""
    event_date_value = special_date["event_date"]
    category = special_date["category"]
    if category in ("anniversary", "birthday"):
        next_occurrence = _next_recurrence(event_date_value, today)
        return {
            "title": special_date["title"],
            "event_date": event_date_value,
            "days_until": (next_occurrence - today).days,
            "category": category,
            "next_occurrence_date": next_occurrence,
        }
    # category == "special": tek seferlik. Geçmiş ise dashboard listesinden düş.
    days_until = (event_date_value - today).days
    if days_until < 0:
        return None
    return {
        "title": special_date["title"],
        "event_date": event_date_value,
        "days_until": days_until,
        "category": category,
        "next_occurrence_date": None,
    }


def ensure_scoped_storage_path(
    storage_path: str | None,
    *,
    bucket: str,
    allowed_scope_ids: list[str],
) -> None:
    if not storage_path:
        return
    if not any(storage_path.startswith(f"{bucket}/{scope_id}/") for scope_id in allowed_scope_ids):
        raise HTTPException(
            status_code=400,
            detail=f"Depolama yolu izin verilen {bucket} alanlarından birinde olmalı.",
        )


def ensure_couple_storage_path(storage_path: str | None, *, bucket: str, couple_id: str) -> None:
    ensure_scoped_storage_path(storage_path, bucket=bucket, allowed_scope_ids=[couple_id])


def ensure_memory_media_paths(media: list[dict[str, Any]], *, scope_ids: list[str]) -> None:
    for item in media:
        ensure_scoped_storage_path(item.get("storage_path"), bucket="memories", allowed_scope_ids=scope_ids)
        ensure_scoped_storage_path(item.get("thumbnail_path"), bucket="memories", allowed_scope_ids=scope_ids)


class StoreProtocol(Protocol):
    # -- kimlik doğrulama -----------------------------------------------------
    # Kimlik kayıtları (users) profil kayıtlarından (profiles) ayrıdır ve aynı
    # UUID'yi paylaşır: users kimlik bilgisini, profiles uygulama verisini tutar.

    def create_user(self, email: str, password_hash: str) -> dict[str, Any]: ...

    def get_user_by_email(self, email: str) -> dict[str, Any] | None: ...

    def get_user_by_id(self, user_id: str) -> dict[str, Any] | None: ...

    def update_user(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def get_user_by_device_token(self, device_token: str) -> dict[str, Any] | None:
        """Cihazın kayıtlı bildirim jetonundan hesabı bul.

        Yalnızca hesap sahiplenme akışında kullanılır: cihazın bu hesaba daha
        önce kaydedilmiş olması, kullanıcının o cihazda oturum açmış olduğunun
        kanıtıdır.
        """
        ...

    def create_refresh_token(
        self,
        user_id: str,
        token_hash: str,
        expires_at: datetime,
        user_agent: str | None = None,
        *,
        session_version: int | None = None,
    ) -> dict[str, Any]:
        """`session_version` verilirse ve kullanıcının sürümü bu arada arttıysa 401."""
        ...

    def get_refresh_token(self, token_hash: str) -> dict[str, Any] | None: ...

    def revoke_refresh_token(self, token_id: str, replaced_by: str | None = None) -> None: ...

    def revoke_user_refresh_tokens(self, user_id: str) -> int:
        """Kullanıcının bütün oturumlarını kapat; `session_version` artar, access token'lar da düşer."""
        ...

    def create_email_token(
        self, user_id: str, purpose: str, token_hash: str, expires_at: datetime
    ) -> dict[str, Any]: ...

    def consume_email_token(self, token_hash: str, purpose: str) -> dict[str, Any] | None: ...

    def purge_expired_auth_tokens(self) -> int: ...

    # -- bakım işleri ---------------------------------------------------------
    # Zamanlanmış işler bu metodları `/internal/jobs/*` uçları üzerinden çağırır.

    def queue_nostalgia_notifications(self, run_date: date) -> int: ...

    def unlock_due_capsules(self, now: datetime | None = None) -> int:
        """Kuyruğa eklenen `capsule_ready` bildirim sayısını döndürür."""
        ...

    def cleanup_expired_invites(self, retention_days: int = 7) -> int: ...

    def cleanup_orphan_storage(self, older_than_hours: int = 24) -> int: ...

    # -- profil ve uygulama verisi -------------------------------------------

    def ensure_profile(
        self, user_id: str, email: str | None = None, full_name: str | None = None
    ) -> dict[str, Any]: ...

    def get_profile(self, user_id: str) -> dict[str, Any]: ...

    def update_profile(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def delete_account(self, user_id: str) -> None: ...

    def register_device(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def unregister_device(self, user_id: str, token: str) -> None: ...

    def get_active_couple_id(self, user_id: str) -> str | None: ...

    def get_couple(self, user_id: str) -> dict[str, Any]: ...

    def create_pair_invite(
        self,
        user_id: str,
        invitee_email: str,
        attach_existing_memories: bool = False,
    ) -> dict[str, Any]: ...

    def redeem_pair_invite(self, user_id: str, code: str) -> dict[str, Any]: ...

    def recover_pair_invite(self, email: str) -> dict[str, Any]: ...

    def update_couple(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def get_restorable_couple(self, user_id: str) -> dict[str, Any] | None: ...

    def restore_couple(self, user_id: str) -> dict[str, Any]: ...

    def create_restore_request(self, user_id: str) -> dict[str, Any]:
        """İsteği aç. Dönen sözlüğün `_email` anahtarı alıcıya gidecek e-postanın verisidir."""
        ...

    def accept_restore_request(self, user_id: str, archived_couple_id: str) -> dict[str, Any]: ...

    def decline_restore_request(self, user_id: str, archived_couple_id: str) -> dict[str, Any]: ...

    def cancel_restore_request(self, user_id: str) -> dict[str, Any]: ...

    def create_memory(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def list_memories(
        self, user_id: str, limit: int, offset: int, *,
        q: str | None = None, media_type: MemoryMediaFilter | None = None,
    ) -> list[dict[str, Any]]: ...

    def get_memory(self, user_id: str, memory_id: str) -> dict[str, Any]: ...

    def delete_memory(self, user_id: str, memory_id: str) -> bool: ...

    def update_memory(self, user_id: str, memory_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def add_comment(self, user_id: str, memory_id: str, body: str) -> dict[str, Any]: ...

    def delete_memory_comment(self, user_id: str, memory_id: str, comment_id: str) -> None: ...

    def add_memory_media(
        self, user_id: str, memory_id: str, media: list[dict[str, Any]], *, client_operation_id: str | None = None
    ) -> dict[str, Any]: ...

    def delete_memory_media(self, user_id: str, memory_id: str, media_id: str) -> dict[str, Any]: ...

    def memories_map(self, user_id: str) -> list[dict[str, Any]]: ...

    def export_memories(self, user_id: str) -> tuple[list[dict[str, Any]], dict[str, Path]]:
        """Anılar ve `storage_path` → diskteki dosya eşlemesi; dosyalar okunmaz."""
        ...

    def create_upload_presign(
        self, user_id: str, file_name: str, folder: str, *, content_type: str, content_length: int
    ) -> dict[str, Any]: ...

    def get_upload_owner(self, storage_path: str) -> str:
        """Ayırmanın sahibi; ayırma yoksa 403."""
        ...

    def complete_upload(self, storage_path: str, size: int) -> None:
        """Biten yüklemenin gerçek boyutunu kotaya yaz. Kota aşımında (413) kayıt silinir."""
        ...

    def list_bucket_items(self, user_id: str, limit: int = 50, offset: int = 0) -> list[dict[str, Any]]: ...

    def create_bucket_item(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def update_bucket_item(self, user_id: str, item_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def complete_bucket_item(self, user_id: str, item_id: str, proof_memory_id: str) -> dict[str, Any]: ...

    def uncomplete_bucket_item(self, user_id: str, item_id: str) -> dict[str, Any]: ...

    def archive_bucket_item(self, user_id: str, item_id: str) -> dict[str, Any]: ...

    def unarchive_bucket_item(self, user_id: str, item_id: str) -> dict[str, Any]: ...

    def delete_bucket_item(self, user_id: str, item_id: str) -> None: ...

    def list_special_dates(self, user_id: str, limit: int = 50, offset: int = 0) -> list[dict[str, Any]]: ...

    def create_special_date(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def update_special_date(self, user_id: str, date_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def delete_special_date(self, user_id: str, date_id: str) -> None: ...

    def create_future_capsule(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]: ...

    def list_future_capsules(self, user_id: str, limit: int = 50, offset: int = 0) -> list[dict[str, Any]]: ...

    def unlock_future_capsule(self, user_id: str, capsule_id: str) -> dict[str, Any]: ...

    def update_future_capsule(
        self, user_id: str, capsule_id: str, payload: dict[str, Any]
    ) -> dict[str, Any]: ...

    def delete_future_capsule(self, user_id: str, capsule_id: str) -> None: ...

    def create_nudge(self, user_id: str) -> dict[str, Any]: ...

    def get_user_push_tokens(self, user_id: str) -> list[str]: ...

    def remove_push_token(self, token: str) -> None: ...

    def list_pending_notifications(self, limit: int = 50) -> list[dict[str, Any]]: ...

    def claim_notification(self, notification_id: str) -> bool: ...

    def mark_notification_delivered(self, notification_id: str) -> None: ...

    def unmark_notification_delivered(self, notification_id: str) -> None: ...

    def build_dashboard(self, user_id: str) -> dict[str, Any]: ...


@trace_public_methods
@dataclass
class InMemoryStore:
    profiles: dict[str, dict[str, Any]]
    devices: dict[str, list[dict[str, Any]]]
    invites: dict[str, dict[str, Any]]
    couples: dict[str, dict[str, Any]]
    memories: dict[str, dict[str, Any]]
    bucket_items: dict[str, dict[str, Any]]
    special_dates: dict[str, dict[str, Any]]
    future_capsules: dict[str, dict[str, Any]]
    notifications: dict[str, list[dict[str, Any]]]
    # D4: invite redemption GET-check-INSERT sırasını seri hale getirir.
    _redeem_lock: threading.RLock = field(default_factory=threading.RLock, repr=False, compare=False)
    # D5: redeem brute-force koruması. Kullanıcı başına son 1 saatteki deneme
    # timestamp'leri tutulur; 10'u aşan istekler 429 ile reddedilir.
    # S-005 enumeration mask'i ile kombinasyonda kod alanını pratik dışı kılar.
    _redeem_attempts: dict[str, list[datetime]] = field(
        default_factory=dict, repr=False, compare=False
    )
    # Kimlik doğrulama kayıtları. Üretimde bunların karşılığı users /
    # refresh_tokens / auth_email_tokens tablolarıdır.
    users: dict[str, dict[str, Any]] = field(default_factory=dict)
    refresh_tokens: dict[str, dict[str, Any]] = field(default_factory=dict)
    email_tokens: dict[str, dict[str, Any]] = field(default_factory=dict)
    memory_write_operations: dict[tuple[str, str], dict[str, str]] = field(default_factory=dict)
    restore_requests: dict[str, dict[str, Any]] = field(default_factory=dict)
    storage_uploads: dict[str, dict[str, Any]] = field(default_factory=dict)
    _memory_write_lock: threading.RLock = field(default_factory=threading.RLock, repr=False, compare=False)

    # -- kimlik doğrulama -----------------------------------------------------

    def create_user(self, email: str, password_hash: str) -> dict[str, Any]:
        normalized = email.strip().lower()
        if any(user["email"].strip().lower() == normalized for user in self.users.values()):
            raise HTTPException(status_code=409, detail="Bu e-posta zaten kayıtlı.")
        now = utcnow()
        user = {
            "id": generate_id(),
            "email": email.strip(),
            "password_hash": password_hash,
            "email_verified_at": None,
            "disabled_at": None,
            "last_login_at": None,
            "password_set_at": now,
            "session_version": 0,
            "created_at": now,
            "updated_at": now,
        }
        self.users[user["id"]] = user
        return dict(user)

    def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        normalized = email.strip().lower()
        for user in self.users.values():
            if user["email"].strip().lower() == normalized:
                return dict(user)
        return None

    def get_user_by_id(self, user_id: str) -> dict[str, Any] | None:
        user = self.users.get(user_id)
        return dict(user) if user else None

    def get_user_by_device_token(self, device_token: str) -> dict[str, Any] | None:
        for owner_id, devices in self.devices.items():
            if any(entry["token"] == device_token for entry in devices):
                return self.get_user_by_id(owner_id)
        return None

    def update_user(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        user = self.users.get(user_id)
        if user is None:
            raise HTTPException(status_code=404, detail="Kullanıcı bulunamadı.")
        user.update(payload)
        user["updated_at"] = utcnow()
        return dict(user)

    def create_refresh_token(
        self,
        user_id: str,
        token_hash: str,
        expires_at: datetime,
        user_agent: str | None = None,
        *,
        session_version: int | None = None,
    ) -> dict[str, Any]:
        if session_version is not None and self.users[user_id]["session_version"] != session_version:
            raise HTTPException(status_code=401, detail="Oturum geçersiz. Lütfen tekrar giriş yap.")
        record = {
            "id": generate_id(),
            "user_id": user_id,
            "token_hash": token_hash,
            "expires_at": expires_at,
            "revoked_at": None,
            "replaced_by": None,
            "user_agent": user_agent,
            "created_at": utcnow(),
        }
        self.refresh_tokens[record["id"]] = record
        return dict(record)

    def get_refresh_token(self, token_hash: str) -> dict[str, Any] | None:
        for record in self.refresh_tokens.values():
            if record["token_hash"] == token_hash:
                return dict(record)
        return None

    def revoke_refresh_token(self, token_id: str, replaced_by: str | None = None) -> None:
        record = self.refresh_tokens.get(token_id)
        if record is None or record["revoked_at"] is not None:
            return
        record["revoked_at"] = utcnow()
        record["replaced_by"] = replaced_by

    def revoke_user_refresh_tokens(self, user_id: str) -> int:
        now = utcnow()
        revoked = 0
        if user_id in self.users:
            self.users[user_id]["session_version"] += 1
        for record in self.refresh_tokens.values():
            if record["user_id"] == user_id and record["revoked_at"] is None:
                record["revoked_at"] = now
                revoked += 1
        return revoked

    def create_email_token(
        self, user_id: str, purpose: str, token_hash: str, expires_at: datetime
    ) -> dict[str, Any]:
        record = {
            "id": generate_id(),
            "user_id": user_id,
            "purpose": purpose,
            "token_hash": token_hash,
            "expires_at": expires_at,
            "consumed_at": None,
            "created_at": utcnow(),
        }
        self.email_tokens[record["id"]] = record
        return dict(record)

    def consume_email_token(self, token_hash: str, purpose: str) -> dict[str, Any] | None:
        now = utcnow()
        for record in self.email_tokens.values():
            if (
                record["token_hash"] == token_hash
                and record["purpose"] == purpose
                and record["consumed_at"] is None
                and record["expires_at"] > now
            ):
                record["consumed_at"] = now
                return dict(record)
        return None

    def purge_expired_auth_tokens(self) -> int:
        now = utcnow()
        expired_refresh = [
            key for key, record in self.refresh_tokens.items() if record["expires_at"] <= now
        ]
        expired_email = [
            key for key, record in self.email_tokens.items() if record["expires_at"] <= now
        ]
        for key in expired_refresh:
            del self.refresh_tokens[key]
        for key in expired_email:
            del self.email_tokens[key]
        return len(expired_refresh) + len(expired_email)

    # -- bakım işleri ---------------------------------------------------------

    def queue_nostalgia_notifications(self, run_date: date) -> int:
        """Tam bir yıl önce yaşanmış anılar için partnerlere bildirim kuyruğa ekle."""
        target = run_date.replace(year=run_date.year - 1)
        queued = 0
        for memory in self.memories.values():
            happened = memory.get("happened_at")
            if happened is None:
                continue
            happened_date = happened.date() if isinstance(happened, datetime) else happened
            if happened_date != target:
                continue
            couple_id = memory.get("couple_id")
            if not couple_id:
                continue
            for member_id in self._active_member_ids(couple_id):
                dedupe_key = f"nostalgia:{memory['id']}:{member_id}"
                bucket = self.notifications.setdefault(couple_id, [])
                if any(item.get("dedupe_key") == dedupe_key for item in bucket):
                    continue
                bucket.append(
                    {
                        "id": generate_id(),
                        "couple_id": couple_id,
                        "recipient_profile_id": member_id,
                        "type": "nostalgia",
                        "title": "Bugün bir yıldönümü",
                        "body": "Bir yıl önce bugün bir anı biriktirmiştiniz.",
                        "related_memory_id": memory["id"],
                        "dedupe_key": dedupe_key,
                        "delivered_at": None,
                        "created_at": utcnow(),
                    }
                )
                queued += 1
        return queued

    def unlock_due_capsules(self, now: datetime | None = None) -> int:
        """Açılma zamanı gelen kapsülleri aç ve üyeleri bilgilendir.

        Dönen sayı, kuyruğa eklenen bildirim sayısıdır (kapsül sayısı değil) —
        üretimdeki `unlock_due_future_capsules` SQL fonksiyonuyla aynı sözleşme.
        """
        moment = now or utcnow()
        queued = 0
        for capsule in self.future_capsules.values():
            if capsule.get("status") != "locked":
                continue
            open_at = capsule.get("open_at")
            if not isinstance(open_at, datetime) or open_at > moment:
                continue
            capsule["status"] = "available"

            couple_id = capsule.get("couple_id")
            if not couple_id:
                continue
            for member_id in self._active_member_ids(couple_id):
                profile = self.profiles.get(member_id) or {}
                if not (profile.get("notification_enabled", True) and profile.get("notify_capsules", True)):
                    continue
                dedupe_key = f"capsule_ready:{capsule['id']}:{member_id}"
                bucket = self.notifications.setdefault(couple_id, [])
                if any(item.get("dedupe_key") == dedupe_key for item in bucket):
                    continue
                bucket.append(
                    {
                        "id": generate_id(),
                        "couple_id": couple_id,
                        "recipient_profile_id": member_id,
                        "type": "capsule_ready",
                        "title": "Zaman kapsülün açıldı",
                        "body": "Birlikte sakladığınız zaman kapsülü artık açılabilir. Hemen göz at.",
                        "related_memory_id": None,
                        "dedupe_key": dedupe_key,
                        "delivered_at": None,
                        "created_at": utcnow(),
                    }
                )
                queued += 1
        return queued

    def cleanup_expired_invites(self, retention_days: int = 7) -> int:
        cutoff = utcnow() - timedelta(days=retention_days)
        stale = [
            invite_id
            for invite_id, invite in self.invites.items()
            if invite.get("accepted_by") is None and invite.get("expires_at", utcnow()) < cutoff
        ]
        for invite_id in stale:
            del self.invites[invite_id]
        return len(stale)

    def cleanup_orphan_storage(self, older_than_hours: int = 24) -> int:
        # Bellek içi depoda dosya yok; iş yapılacak bir şey de yok.
        return 0

    def _active_member_ids(self, couple_id: str) -> list[str]:
        couple = self.couples.get(couple_id) or {}
        memberships = couple.get("memberships", {})
        return [
            profile_id
            for profile_id in couple.get("member_ids", [])
            if (memberships.get(profile_id) or {}).get("left_at") is None
        ]

    def ensure_profile(
        self, user_id: str, email: str | None = None, full_name: str | None = None
    ) -> dict[str, Any]:
        if user_id not in self.profiles:
            now = utcnow()
            self.profiles[user_id] = {
                "id": user_id,
                "email": email,
                "full_name": full_name,
                "avatar_url": None,
                "timezone": "Europe/Istanbul",
                "notification_enabled": True,
                **NOTIFICATION_PREFERENCE_DEFAULTS,
                "created_at": now,
                "updated_at": now,
            }
        else:
            for key, value in NOTIFICATION_PREFERENCE_DEFAULTS.items():
                self.profiles[user_id].setdefault(key, value)
            if email and not self.profiles[user_id]["email"]:
                self.profiles[user_id]["email"] = email
            if full_name and not self.profiles[user_id]["full_name"]:
                self.profiles[user_id]["full_name"] = full_name
            self.profiles[user_id]["updated_at"] = utcnow()
        return self.profiles[user_id]

    def get_profile(self, user_id: str) -> dict[str, Any]:
        profile = self.profiles.get(user_id)
        if not profile:
            raise HTTPException(status_code=404, detail="Profil bulunamadı.")
        return profile

    def update_profile(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        # J1: route exclude_unset=True kullanır; payload boş gelirse PATCH no-op.
        if not payload:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        # F2: schema'yı bypass eden çağrılar email/created_at gibi alanları yazamasın.
        sanitized = {k: v for k, v in payload.items() if k in _ALLOWED_PROFILE_UPDATE_KEYS}
        profile = self.get_profile(user_id)
        previous_avatar = avatar_storage_path(profile.get("avatar_url"))
        # bool prefs için None = "değiştirme"; nullable string'ler (full_name,
        # avatar_url, timezone) için explicit None = "temizle" demektir.
        _boolean_keys = {
            "notification_enabled",
            "notify_nostalgia",
            "notify_capsules",
            "notify_memory_activity",
            "notify_bucket_activity",
        }
        for key, value in sanitized.items():
            if value is None and key in _boolean_keys:
                continue
            profile[key] = value
        profile["updated_at"] = utcnow()
        if previous_avatar != avatar_storage_path(profile.get("avatar_url")):
            row = self.storage_uploads.get(storage_object_id(previous_avatar or "") or "")
            if row is not None and row["profile_id"] == user_id:
                self._release_upload(previous_avatar)
        return profile

    def delete_account(self, user_id: str) -> None:
        """F5 / KVKK — Hesap silme. Cascade temizlik (InMemoryStore).

        Akış:
        1. Profil yoksa 404. Profil varsa → aktif couple varsa önce archive
           (left_at, status=archived) — restore akışıyla parite. Karşı tarafın
           verisi (anılar, bucket, capsule) couple'a bağlı olarak korunur ama
           bu kullanıcı için artık erişilemez. Eski Membership Privacy davranışı
           (S-009 storage rename) update_couple üzerinden tetiklenir.
        2. Bu kullanıcının yazdığı tüm anıları sil (memory_id orphan olduğu için
           transferring yerine delete — couple üyesi artık yok).
        3. Bucket items: silinmez (couple'a aittir, partner kullanmaya devam
           eder). Yaratıcı id'si kalır ama partner devam edebilir.
        4. Pair invites: kullanıcının yarattığı veya kabul ettiği davetleri sil.
        5. Cihazlar (push tokens): sil — kullanıcı artık push almaz.
        6. Nudge / bildirimler: bu couple'a ait kayıtlar duruyor; recipient/sender
           yok olduğu için zaten erişilemez. Cleanup nightly cron işi.
        7. Profili ve kimlik kaydını sil (en son).
        """
        if user_id not in self.profiles:
            raise HTTPException(status_code=404, detail="Profil bulunamadı.")

        # 1) Aktif couple varsa arşivle (left_at, status=archived).
        active_couple_id = self.get_active_couple_id(user_id)
        if active_couple_id:
            # update_couple ile parite: hem status hem membership left_at set edilir.
            self.update_couple(user_id, {"status": "archived"})

        # 2) Bu kullanıcının yazdığı tüm anıları sil (storage path cleanup yok —
        # InMemoryStore dev/test only; gerçek storage DatabaseStore'da temizlenir).
        memory_ids_to_delete = [
            mid for mid, memory in self.memories.items() if memory.get("author_id") == user_id
        ]
        for mid in memory_ids_to_delete:
            del self.memories[mid]

        # Üretimdeki cascade'lerin karşılığı: üyelik, geri açma istekleri, kota.
        for couple in self.couples.values():
            if user_id in couple["member_ids"]:
                couple["member_ids"].remove(user_id)
        self.restore_requests = {
            key: row
            for key, row in self.restore_requests.items()
            if user_id not in (row["requester_profile_id"], row["responder_profile_id"])
        }
        self.storage_uploads = {
            key: row for key, row in self.storage_uploads.items() if row["profile_id"] != user_id
        }

        # 3) Bu kullanıcının yarattığı veya kabul ettiği davetleri sil.
        invite_ids_to_delete = [
            inv_id
            for inv_id, invite in self.invites.items()
            if invite.get("created_by") == user_id or invite.get("accepted_by") == user_id
        ]
        for inv_id in invite_ids_to_delete:
            del self.invites[inv_id]

        # 4) Push token'ları sil.
        self.devices.pop(user_id, None)

        # 5) Profili ve kimlik kaydını sil (oturum/e-posta token'ları dahil).
        del self.profiles[user_id]
        self.users.pop(user_id, None)
        self.memory_write_operations = {
            key: value for key, value in self.memory_write_operations.items() if key[0] != user_id
        }
        for token_id in [
            key for key, record in self.refresh_tokens.items() if record["user_id"] == user_id
        ]:
            del self.refresh_tokens[token_id]
        for token_id in [
            key for key, record in self.email_tokens.items() if record["user_id"] == user_id
        ]:
            del self.email_tokens[token_id]

    def register_device(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        token = payload["token"]
        # S-008: token hijack koruması. DatabaseStore ile parite — başka bir
        # kullanıcının kayıtlı token'ını talep eden bir istek 409 ile reddedilir.
        # Eski kullanıcı `unregister_device` ile token'ı bırakana kadar yeni
        # kullanıcıya yasak. Aksi halde saldırgan ele geçirdiği push token'ı
        # kendi hesabına bağlayıp kurbanın bildirimlerini alabilir.
        for owner_id, devices in self.devices.items():
            if owner_id == user_id:
                continue
            if any(entry["token"] == token for entry in devices):
                raise HTTPException(
                    status_code=409,
                    detail="Bu cihaz başka bir hesaba bağlı. Önce eski hesaptan çıkış yapın.",
                )
        device = {
            "id": generate_id(),
            "token": token,
            "platform": payload["platform"],
            "app_version": payload.get("app_version"),
            "created_at": utcnow(),
            "delivered_at": None,
        }
        self.devices.setdefault(user_id, [])
        # Aynı kullanıcının önceki kaydını yenisi ile değiştir (meta refresh).
        self.devices[user_id] = [
            entry for entry in self.devices[user_id] if entry["token"] != token
        ]
        self.devices[user_id].append(device)
        return device

    def unregister_device(self, user_id: str, token: str) -> None:
        # F3: kullanıcı cihazdan çıkış yapınca push gelmesin. İdempotent:
        # token bulunmasa bile sessizce başarılı dön (mobil "logout retry"
        # akışında kullanıcıyı hatayla karşılaştırmamak için).
        existing = self.devices.get(user_id, [])
        self.devices[user_id] = [entry for entry in existing if entry["token"] != token]

    def get_active_couple_id(self, user_id: str) -> str | None:
        for couple_id, couple in list(self.couples.items()):
            if couple["status"] == "active" and user_id in couple["member_ids"]:
                return couple_id
        return None

    def _partner_ids(self, couple_id: str, user_id: str) -> list[str]:
        couple = self.couples[couple_id]
        return [member_id for member_id in couple["member_ids"] if member_id != user_id]

    def _allows_notification(self, user_id: str, preference_key: str) -> bool:
        profile = self.profiles.get(user_id)
        if not profile:
            return False
        return bool(profile.get("notification_enabled", True)) and bool(profile.get(preference_key, True))

    def _create_partner_notification(
        self,
        *,
        couple_id: str,
        sender_id: str,
        preference_key: str,
        notification_type: str,
        title: str,
        body: str,
        related_memory_id: str | None = None,
    ) -> dict[str, Any] | None:
        now = utcnow()
        for recipient_id in self._partner_ids(couple_id, sender_id):
            if not self._allows_notification(recipient_id, preference_key):
                continue
            notification = {
                "id": generate_id(),
                "couple_id": couple_id,
                "recipient_profile_id": recipient_id,
                "type": notification_type,
                "title": title,
                "body": body,
                "related_memory_id": related_memory_id,
                "created_at": now,
                "delivered_at": None,
            }
            self.notifications.setdefault(couple_id, []).append(notification)
            return notification
        return None

    def _member_joined_at(self, couple: dict[str, Any], member_id: str) -> datetime | None:
        """D-007 yardımcısı — üyenin couple'a katıldığı an.

        Migration `couple_members.joined_at` kolonu (default `now()`) ile
        eşleşir. InMemoryStore tarihsel olarak per-member timestamp tutmuyordu;
        membership kaydında `joined_at` varsa onu, yoksa `couple.created_at` ile
        fallback yapıyoruz (couple yaratımı = ikinci üyenin katılım anı).
        """
        memberships = couple.get("memberships", {})
        joined = memberships.get(member_id, {}).get("joined_at")
        return joined if joined is not None else couple.get("created_at")

    def _public_members(self, couple: dict[str, Any]) -> list[dict[str, Any]]:
        """D-007 — `CoupleResponse.members` için public projeksiyon listesi."""
        return [
            public_member_view(
                self.get_profile(member_id),
                joined_at=self._member_joined_at(couple, member_id),
            )
            for member_id in couple["member_ids"]
        ]

    def get_couple(self, user_id: str) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Aktif bağlantı bulunamadı.")
        couple = self.couples[couple_id]
        return {
            **couple,
            "members": self._public_members(couple),
        }

    def create_pair_invite(
        self,
        user_id: str,
        invitee_email: str,
        attach_existing_memories: bool = False,
    ) -> dict[str, Any]:
        if self.get_active_couple_id(user_id):
            raise HTTPException(status_code=400, detail="Zaten aktif bir bağlantın var.")
        normalized_invitee = invitee_email.lower().strip()

        # B-008: kendine davet engeli. Hem profile.email hem de invitee_email
        # eşleşmesi reddedilir (e-mail varyasyonu olabilir).
        creator_profile = self.profiles.get(user_id)
        creator_email = (creator_profile.get("email") or "").lower().strip() if creator_profile else ""
        if creator_email and creator_email == normalized_invitee:
            raise HTTPException(status_code=400, detail="Kendinize davet gönderemezsiniz.")
        matching_profile_id = next(
            (
                pid
                for pid, profile in self.profiles.items()
                if (profile.get("email") or "").lower().strip() == normalized_invitee
            ),
            None,
        )
        if matching_profile_id == user_id:
            raise HTTPException(status_code=400, detail="Kendinize davet gönderemezsiniz.")

        now = utcnow()

        # B-010 idempotency: aynı kullanıcı için kabul edilmemiş davet varsa onu
        # yeniden kullan. Birden fazla davet üretmek partner bağlama akışını
        # karıştırır. B-030: süresi dolmuş ama kabul edilmemiş davet de bulunur
        # (expiry filtresi yok); aksi halde production'da migration 18'deki partial
        # unique index INSERT'i engeller, InMemory tarafında da gereksiz duplicate
        # satır kalırdı.
        existing = next(
            (
                entry
                for entry in self.invites.values()
                if entry["created_by"] == user_id and not entry["accepted_by"]
            ),
            None,
        )
        if existing is not None:
            # B-021: invitee_email + attach_existing_memories her idempotent çağrıda
            # güncel opt-in değerine senkronlanır (kullanıcı UI'da toggle'ı değiştirip
            # yeniden çağırabilir).
            existing["invitee_email"] = normalized_invitee
            existing["attach_existing_memories"] = attach_existing_memories
            # B-031: kod + geçerlilik YALNIZCA mevcut davet süresi dolmuşsa tazelenir.
            # Hâlâ geçerli davette kodu yeniden üretmek, kullanıcının zaten paylaştığı
            # kodu geçersiz kılar → eşleşme akışında regresyon. Geçerli davette mevcut
            # code/expires_at korunur (B-010 idempotency).
            if existing["expires_at"] <= now:
                existing["code"] = generate_invite_code()
                existing["expires_at"] = now + timedelta(hours=get_settings().invite_ttl_hours)
            return existing

        invite = {
            "id": generate_id(),
            "code": generate_invite_code(),
            "created_by": user_id,
            "invitee_email": normalized_invitee,
            "attach_existing_memories": attach_existing_memories,
            "accepted_by": None,
            "created_at": now,
            "expires_at": now + timedelta(hours=get_settings().invite_ttl_hours),
        }
        self.invites[invite["id"]] = invite
        return invite

    def recover_pair_invite(self, email: str) -> dict[str, Any]:
        normalized = email.lower().strip()
        invite = next(
            (
                entry
                for entry in self.invites.values()
                if entry.get("invitee_email") == normalized
                and not entry["accepted_by"]
                and entry["expires_at"] >= utcnow()
            ),
            None,
        )
        if not invite:
            raise HTTPException(status_code=404, detail="Bu e-posta için aktif davet bulunamadı.")
        return {"code": invite["code"], "expires_at": invite["expires_at"]}

    def redeem_pair_invite(self, user_id: str, code: str) -> dict[str, Any]:
        # D4: GET-check-INSERT sırasını serialize et. Threading veya async
        # geçişinde TOCTOU race oluşmaz; tek invite iki kez accepted olamaz.
        with self._redeem_lock:
            # D5: kullanıcı başına saatte 10 redeem girişimi sınırı. S-005
            # enumeration mask'i ile birlikte brute-force pratik dışı kalır.
            now = utcnow()
            window_start = now - timedelta(hours=1)
            attempts = [ts for ts in self._redeem_attempts.get(user_id, []) if ts >= window_start]
            if len(attempts) >= 10:
                self._redeem_attempts[user_id] = attempts
                raise HTTPException(
                    status_code=429,
                    detail="Çok fazla davet denemesi. Lütfen sonra tekrar dene.",
                )
            attempts.append(now)
            self._redeem_attempts[user_id] = attempts
            if self.get_active_couple_id(user_id):
                raise HTTPException(status_code=400, detail="Zaten aktif bir bağlantın var.")
            invite = next((entry for entry in self.invites.values() if entry["code"] == code.upper()), None)
            # S-005: enumeration oracle korumasını garantilemek için "geçersiz kod"
            # ailesindeki tüm dallar (yok / süresi dolmuş / kullanılmış /
            # creator zaten couple'a sahip) tek generic 400 mesajına maskelenir.
            # Saldırgan status code veya detay üzerinden kodun durumunu
            # ayırt edemez. Self-redeem ayrı kalır: saldırgan zaten kendi kodunu
            # bildiği için enumeration sızıntısı oluşmaz. DatabaseStore ile parite.
            generic_invalid = HTTPException(
                status_code=400, detail="Geçersiz veya süresi dolmuş davet kodu."
            )
            if not invite:
                raise generic_invalid
            if invite["created_by"] == user_id:
                raise HTTPException(status_code=400, detail="Kendi davetinizi kullanamazsınız.")
            if invite["accepted_by"]:
                raise generic_invalid
            if invite["expires_at"] < utcnow():
                raise generic_invalid
            if self.get_active_couple_id(invite["created_by"]):
                raise generic_invalid

            now = utcnow()
            couple_id = generate_id()
            self.couples[couple_id] = {
                "id": couple_id,
                "status": "active",
                "relationship_start_date": None,
                "member_ids": [invite["created_by"], user_id],
                # D-007: couple_members.joined_at simetrisi. Her iki üye redeem
                # anında katıldığı için aynı timestamp paylaşılır; ileride solo
                # → couple geçişi farklı bir kullanıcı için ayrı joined_at
                # gerektirirse buradan extend edilebilir.
                "memberships": {
                    invite["created_by"]: {"joined_at": now, "left_at": None},
                    user_id: {"joined_at": now, "left_at": None},
                },
                "created_at": now,
                "updated_at": now,
            }
            invite["accepted_by"] = user_id
            invite["accepted_at"] = now
            # B-021 / S-018: solo anıların couple'a iliştirilmesi opt-in.
            # Davet sahibi create_pair_invite sırasında attach_existing_memories=True
            # set ettiyse aktarılır; aksi halde anılar kişisel kalır.
            # DatabaseStore ile parite (db_store.py:redeem_pair_invite).
            if invite.get("attach_existing_memories"):
                self._attach_solo_memories_to_couple(invite["created_by"], couple_id)
            return self.get_couple(user_id)

    def _attach_solo_memories_to_couple(self, owner_id: str, couple_id: str) -> None:
        now = utcnow()
        for memory in self.memories.values():
            if memory.get("owner_id") == owner_id and memory.get("couple_id") is None:
                memory["couple_id"] = couple_id
                memory["updated_at"] = now

    def update_couple(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        # J1: boş PATCH no-op; route exclude_unset=True ile çağırır.
        if not payload:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Aktif bağlantı bulunamadı.")
        couple = self.couples[couple_id]
        previous_status = couple["status"]
        # Skip-None sweep: explicit null = "alanı temizle" (örn.
        # relationship_start_date'i sıfırla). Schema dışı anahtarlar zaten
        # CoupleUpdateRequest tarafından elenir; burada sadece allowed key seti
        # kullanılır (defansif).
        _allowed_keys = {"relationship_start_date", "status"}
        for key, value in payload.items():
            if key not in _allowed_keys:
                continue
            # status için None değer "değiştirme" demektir.
            if key == "status" and value is None:
                continue
            couple[key] = value
        now = utcnow()
        couple["updated_at"] = now
        # D1: active→archived geçişinde membership rows'unu kapat. Üretimde
        # couple_members(profile_id) where left_at is null unique index'i
        # active üyelik için tek satır şartı koyar; archived couple'ın member
        # satırları temizlenmezse aynı kullanıcı yeni bir couple'a katılamaz.
        if previous_status == "active" and couple["status"] == "archived":
            memberships = couple.setdefault("memberships", {})
            for member_id in couple["member_ids"]:
                membership = memberships.get(member_id) or {}
                if membership.get("left_at") is None:
                    # joined_at korunur — sadece left_at güncellenir (D-007).
                    membership["left_at"] = now
                    membership.setdefault("joined_at", couple.get("created_at"))
                    memberships[member_id] = membership
        return {
            **couple,
            "members": self._public_members(couple),
        }

    def _find_most_recent_archived_couple(self, user_id: str) -> dict[str, Any] | None:
        candidates: list[tuple[datetime, dict[str, Any]]] = []
        for couple in self.couples.values():
            if couple.get("status") != "archived":
                continue
            if user_id not in couple.get("member_ids", []):
                continue
            membership = couple.get("memberships", {}).get(user_id, {})
            left_at = membership.get("left_at")
            if left_at is None:
                continue
            candidates.append((left_at, couple))
        if not candidates:
            return None
        candidates.sort(key=lambda pair: pair[0], reverse=True)
        return candidates[0][1]

    def _restore_rows(self, couple_id: str) -> list[dict[str, Any]]:
        return [row for row in self.restore_requests.values() if row["couple_id"] == couple_id]

    def _find_restorable_couple(self, user_id: str) -> dict[str, Any] | None:
        """Bekleyen isteği olan çift (önce gelen istek), yoksa en son ayrılınan çift.

        Alıcı arada başkasıyla eşleşip ayrılmışsa en son çifti isteğin çifti
        değildir; istek yine de görünmeli ve yanıtlanabilmelidir.
        """
        now = utcnow()
        pending = [
            row
            for row in self.restore_requests.values()
            if user_id in (row["requester_profile_id"], row["responder_profile_id"])
            and pending_restore_request([row], now)
            and self.couples[row["couple_id"]]["status"] == "archived"
        ]
        if pending:
            first = min(pending, key=lambda row: (row["responder_profile_id"] != user_id, row["created_at"]))
            return self.couples[first["couple_id"]]
        return self._find_most_recent_archived_couple(user_id)

    def get_restorable_couple(self, user_id: str) -> dict[str, Any] | None:
        couple = self._find_restorable_couple(user_id)
        if not couple:
            return {
                "restorable": False,
                "archived_couple_id": None,
                "partner": None,
                "archived_at": None,
                "reason": "no_archived_couple",
                "requires_consent": False,
                "request": None,
            }

        memberships = couple.get("memberships", {})
        member_ids = couple["member_ids"]
        partner_id = next((mid for mid in member_ids if mid != user_id), None)
        # D-007: Ex-partner görünümü public projeksiyonla döner; email/notify_*
        # alanları RestorableCoupleResponse'a sızmaz.
        partner_public = (
            public_member_view(
                self.get_profile(partner_id),
                joined_at=self._member_joined_at(couple, partner_id),
            )
            if partner_id
            else None
        )
        # archived_at: en yeni üye left_at değeri (ikisi normalde aynı an set edilir).
        left_ats = [memberships.get(mid, {}).get("left_at") for mid in member_ids]
        archived_at = max((ts for ts in left_ats if ts is not None), default=None)

        reason = None
        if self.get_active_couple_id(user_id) is not None:
            reason = "self_re_paired"
        elif partner_id and self.get_active_couple_id(partner_id) is not None:
            reason = "partner_re_paired"
        return {
            "restorable": reason is None,
            "archived_couple_id": couple["id"],
            "partner": partner_public,
            "archived_at": archived_at,
            "reason": reason,
            "requires_consent": partner_id is not None,
            "request": restore_request_view(self._restore_rows(couple["id"]), user_id, utcnow()),
        }

    def _require_restorable_couple(self, user_id: str) -> tuple[dict[str, Any], str | None]:
        couple = self._find_restorable_couple(user_id)
        if not couple:
            raise HTTPException(status_code=404, detail="Geri yüklenecek arşivlenmiş bağlantı yok.")
        return couple, next((mid for mid in couple["member_ids"] if mid != user_id), None)

    def _ensure_not_paired_elsewhere(self, user_id: str, partner_id: str | None) -> None:
        if self.get_active_couple_id(user_id) is not None:
            raise HTTPException(
                status_code=409, detail="Şu an başka biriyle eşleşmişsin. Önce o bağlantıyı arşivle."
            )
        if partner_id and self.get_active_couple_id(partner_id) is not None:
            raise HTTPException(
                status_code=409, detail="Eski partnerin başka biriyle eşleşmiş, geri yüklenemez."
            )

    def _close_restore_request(self, couple_id: str, status: str, **actor: str) -> bool:
        """Bekleyen isteği sonuçlandır; `actor` isteğin hangi tarafı olunması gerektiğidir."""
        now = utcnow()
        row = pending_restore_request(self._restore_rows(couple_id), now)
        if row is None or any(row[key] != value for key, value in actor.items()):
            return False
        row.update(status=status, responded_at=now)
        return True

    def _reopen_couple(self, couple: dict[str, Any]) -> None:
        # Kişisel anılar taşınmaz: ne ayrılık öncesi ne de ayrılık dönemi.
        for member_id in couple["member_ids"]:
            couple["memberships"][member_id]["left_at"] = None
        couple["status"] = "active"
        couple["updated_at"] = utcnow()

    def restore_couple(self, user_id: str) -> dict[str, Any]:
        # D3: redeem ile aynı lock'u paylaşarak iki concurrent restore/redeem
        # girişiminin partial unique index'i ihlal etmesini engelle.
        with self._redeem_lock:
            couple, partner_id = self._require_restorable_couple(user_id)
            self._ensure_not_paired_elsewhere(user_id, partner_id)
            # Bu uç çift kimliği taşımaz: daha eski bir partnerin isteği, ekranda en son
            # ayrıldığı kişiyi gören kullanıcı adına kabul edilmesin.
            is_latest = couple is self._find_most_recent_archived_couple(user_id)
            if not is_latest or (
                partner_id
                and not self._close_restore_request(couple["id"], "accepted", responder_profile_id=user_id)
            ):
                raise restore_consent_required_error()
            self._reopen_couple(couple)
            return self.get_couple(user_id)

    def create_restore_request(self, user_id: str) -> dict[str, Any]:
        with self._redeem_lock:
            couple, partner_id = self._require_restorable_couple(user_id)
            self._ensure_not_paired_elsewhere(user_id, partner_id)
            if partner_id is None:
                raise restore_consent_not_needed_error()
            now = utcnow()
            rows = self._restore_rows(couple["id"])
            ensure_restore_request_allowed(rows, user_id, now)
            for row in rows:
                if row["status"] == "pending":
                    row["status"] = "expired"
            request_id = generate_id()
            self.restore_requests[request_id] = {
                "id": request_id,
                "couple_id": couple["id"],
                "requester_profile_id": user_id,
                "responder_profile_id": partner_id,
                "status": "pending",
                "created_at": now,
                "expires_at": now + RESTORE_REQUEST_TTL,
                "responded_at": None,
            }
            recipient = self.users.get(partner_id) or self.get_profile(partner_id)
            return {
                **self.get_restorable_couple(user_id),
                "_email": {
                    "to": recipient["email"],
                    "requester_name": self.get_profile(user_id).get("full_name"),
                },
            }

    def _require_incoming_request(self, user_id: str, couple_id: str) -> str:
        """Bu çift için kullanıcıya gelmiş bekleyen isteğin göndereni."""
        request = pending_restore_request(self._restore_rows(couple_id), utcnow())
        if (
            request is None
            or request["responder_profile_id"] != user_id
            or self.couples[couple_id]["status"] != "archived"
        ):
            raise restore_request_stale_error()
        return request["requester_profile_id"]

    def accept_restore_request(self, user_id: str, archived_couple_id: str) -> dict[str, Any]:
        with self._redeem_lock:
            requester_id = self._require_incoming_request(user_id, archived_couple_id)
            self._ensure_not_paired_elsewhere(user_id, requester_id)
            self._close_restore_request(archived_couple_id, "accepted", responder_profile_id=user_id)
            self._reopen_couple(self.couples[archived_couple_id])
            return self.get_couple(user_id)

    def decline_restore_request(self, user_id: str, archived_couple_id: str) -> dict[str, Any]:
        with self._redeem_lock:
            self._require_incoming_request(user_id, archived_couple_id)
            self._close_restore_request(archived_couple_id, "declined", responder_profile_id=user_id)
            return self.get_restorable_couple(user_id)

    def cancel_restore_request(self, user_id: str) -> dict[str, Any]:
        with self._redeem_lock:
            couple, _ = self._require_restorable_couple(user_id)
            if not self._close_restore_request(couple["id"], "cancelled", requester_profile_id=user_id):
                raise restore_request_not_found_error()
            return self.get_restorable_couple(user_id)

    def create_memory(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        with self._memory_write_lock:
            couple_id = self.get_active_couple_id(user_id)
            operation_id = payload.get("client_operation_id")
            request_hash = memory_request_hash("create", user_id, couple_id, payload)
            if operation_id:
                replay = self._replay_memory_write(user_id, str(operation_id), request_hash)
                if replay is not None:
                    return replay
            memory_id = generate_id()
            payload = {**payload, "media": new_memory_media([], payload.get("media", []))}
            try:
                result = self._create_memory(user_id, payload, memory_id, couple_id=couple_id)
            except Exception:
                self.memories.pop(memory_id, None)
                if couple_id in self.notifications:
                    self.notifications[couple_id] = [
                        item for item in self.notifications[couple_id] if item.get("related_memory_id") != memory_id
                    ]
                raise
            if operation_id:
                self.memory_write_operations[(user_id, str(operation_id))] = {
                    "request_hash": request_hash, "memory_id": memory_id,
                }
            return result

    def _replay_memory_write(self, user_id: str, operation_id: str, request_hash: str) -> dict[str, Any] | None:
        operation = self.memory_write_operations.get((user_id, operation_id))
        if operation is None:
            return None
        if operation["request_hash"] != request_hash:
            raise HTTPException(status_code=409, detail="Bu işlem kimliği farklı bir istek için kullanılmış.")
        result = deepcopy(self.get_memory(user_id, operation["memory_id"]))
        result.pop("_notification", None)
        return result

    def _create_memory(
        self, user_id: str, payload: dict[str, Any], memory_id: str, *, couple_id: str | None
    ) -> dict[str, Any]:
        if not payload.get("text") and not payload.get("media"):
            raise HTTPException(status_code=400, detail="Bir anı için yazı ya da en az bir medya gerekli.")

        now = utcnow()
        storage_scope_ids = [couple_id] if couple_id else [user_id]
        ensure_memory_media_paths(payload.get("media", []), scope_ids=storage_scope_ids)
        media = [
            {
                "id": generate_id(),
                "storage_path": item["storage_path"],
                "media_type": item["media_type"],
                "thumbnail_path": item.get("thumbnail_path"),
                "url": item["storage_path"],
                "thumbnail_url": item.get("thumbnail_path"),
                "created_at": now,
            }
            for item in payload.get("media", [])
        ]
        memory = {
            "id": memory_id,
            "couple_id": couple_id,
            "owner_id": user_id,
            "author_id": user_id,
            "text": payload.get("text"),
            "happened_at": payload.get("happened_at") or now,
            "latitude": payload.get("latitude"),
            "longitude": payload.get("longitude"),
            "media": media,
            "comments": [],
            "archived": False,
            "created_at": now,
            "updated_at": now,
        }
        self.memories[memory_id] = memory
        notification = None
        if couple_id:
            sender_name = self.profiles.get(user_id, {}).get("full_name") or "Partnerin"
            notification = self._create_partner_notification(
                couple_id=couple_id,
                sender_id=user_id,
                preference_key="notify_memory_activity",
                notification_type="memory_activity",
                title="Yeni anı paylaşıldı",
                body=f"{sender_name} yeni bir anı paylaştı.",
                related_memory_id=memory_id,
            )
        result = dict(memory)
        if notification:
            result["_notification"] = notification
        return result

    def _ensure_memory_access(self, user_id: str, memory_id: str) -> dict[str, Any]:
        memory = self.memories.get(memory_id)
        if not memory:
            raise HTTPException(status_code=404, detail="Anı bulunamadı.")
        active_couple_id = self.get_active_couple_id(user_id)
        is_couple_memory = memory.get("couple_id") and memory["couple_id"] == active_couple_id
        is_solo_owner_memory = memory.get("couple_id") is None and memory.get("owner_id") == user_id
        if not (is_couple_memory or is_solo_owner_memory or self._is_own_archived_memory(user_id, memory)):
            raise HTTPException(status_code=403, detail="Bu anıya erişemezsin.")
        return memory

    def _is_own_archived_memory(self, user_id: str, memory: dict[str, Any]) -> bool:
        """Kullanıcının ayrıldığı bir çiftte kendisinin eklediği anı mı?"""
        couple = self.couples.get(memory.get("couple_id") or "")
        return (
            couple is not None
            and couple["status"] == "archived"
            and memory["author_id"] == user_id
            and (couple.get("memberships", {}).get(user_id) or {}).get("left_at") is not None
        )

    def _writable_memory(self, user_id: str, memory_id: str) -> dict[str, Any]:
        memory = self._ensure_memory_access(user_id, memory_id)
        if self._is_own_archived_memory(user_id, memory):
            raise archived_memory_error()
        return memory

    def _memory_view(self, user_id: str, memory: dict[str, Any]) -> dict[str, Any]:
        if not self._is_own_archived_memory(user_id, memory):
            return memory
        own_comments = [comment for comment in memory["comments"] if comment["author_id"] == user_id]
        return {**memory, "comments": own_comments, "archived": True}

    def list_memories(
        self, user_id: str, limit: int, offset: int, *,
        q: str | None = None, media_type: MemoryMediaFilter | None = None,
    ) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        memories = [
            item
            for item in list(self.memories.values())
            if (couple_id and item.get("couple_id") == couple_id)
            or (item.get("couple_id") is None and item.get("owner_id") == user_id)
            or self._is_own_archived_memory(user_id, item)
        ]
        search = normalize_memory_search(q)
        if search:
            memories = [item for item in memories if search in normalize_memory_search(item.get("text"))]
        if media_type == "note":
            memories = [item for item in memories if not item.get("media") and item.get("text")]
        elif media_type is not None:
            memories = [
                item for item in memories
                if any(media["media_type"] == media_type for media in item.get("media", []))
            ]
        memories.sort(key=lambda item: (item["happened_at"], item["id"]), reverse=True)
        return [self._memory_view(user_id, item) for item in memories[offset : offset + limit]]

    def export_memories(self, user_id: str) -> tuple[list[dict[str, Any]], dict[str, Path]]:
        # InMemoryStore production'da kullanılmaz; export sadece metadata döner
        # (medya binary'leri dosya deposunda, dev modunda yok).
        memories = self.list_memories(user_id, limit=100_000, offset=0)
        return memories, {}

    def get_memory(self, user_id: str, memory_id: str) -> dict[str, Any]:
        return self._memory_view(user_id, self._ensure_memory_access(user_id, memory_id))

    def delete_memory(self, user_id: str, memory_id: str) -> bool:
        try:
            memory = self._ensure_memory_access(user_id, memory_id)
        except HTTPException as exc:
            # 404 (anı yok) ve 403 (erişim yok) için False döner; route bunu
            # 404 olarak yeniden raise eder.
            if exc.status_code in {403, 404}:
                return False
            raise
        # RLS migration 06 ile simetri: silme yetkisi yalnızca yazara aittir.
        # Couple üyeliği erişim için yeterli ama silme için değildir.
        if memory["author_id"] != user_id:
            raise HTTPException(
                status_code=403,
                detail="Bu anıyı sadece oluşturan kişi silebilir.",
            )
        proven = [item for item in self.bucket_items.values() if item.get("proof_memory_id") == memory_id]
        if proven and not self._is_own_archived_memory(user_id, memory):
            raise proof_memory_error()
        # Eski bağlantıda hedef artık geri alınamaz; kanıtıyla birlikte burada planlıya döner.
        for item in proven:
            item.update(status="planned", proof_memory_id=None, completed_at=None, updated_at=utcnow())
        del self.memories[memory_id]
        for item in memory["media"]:
            self._release_upload(item["storage_path"])
            self._release_upload(item.get("thumbnail_path"))
        return True

    def update_memory(
        self, user_id: str, memory_id: str, payload: dict[str, Any]
    ) -> dict[str, Any]:
        # J1: boş PATCH no-op (defansif; route exclude_unset=True yapar).
        if not payload:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        # delete_memory ile simetri: cross-couple / non-existent durumları 404'e
        # maskele ki erişim yetkisi olmayan kullanıcıya anı varlığı sızmasın.
        try:
            memory = self._writable_memory(user_id, memory_id)
        except HTTPException as exc:
            if exc.status_code in {403, 404}:
                raise HTTPException(status_code=404, detail="Anı bulunamadı.") from None
            raise
        if memory["author_id"] != user_id:
            raise HTTPException(
                status_code=403,
                detail="Bu anıyı sadece oluşturan kişi düzenleyebilir.",
            )
        # Paket 2 pattern: schema-allowed key whitelist + explicit-null
        # pass-through (text/latitude/longitude için temizleme).
        for key in ("text", "happened_at", "latitude", "longitude"):
            if key in payload:
                memory[key] = payload[key]
        memory["updated_at"] = utcnow()
        return memory

    def add_comment(self, user_id: str, memory_id: str, body: str) -> dict[str, Any]:
        memory = self._writable_memory(user_id, memory_id)
        # B-012: per-memory hourly comment cap. Son 1 saatte 50'den fazla yorum
        # girişi 429 ile reddedilir.
        window_start = utcnow() - timedelta(hours=1)
        recent = sum(
            1
            for c in memory["comments"]
            if c.get("created_at") and c["created_at"] >= window_start
        )
        if recent >= MEMORY_COMMENT_HOURLY_CAP:
            raise HTTPException(
                status_code=429,
                detail="Bu anıya çok sık yorum yapılıyor. Lütfen biraz bekle.",
            )
        comment = {
            "id": generate_id(),
            "memory_id": memory_id,
            "author_id": user_id,
            "body": body,
            "created_at": utcnow(),
        }
        memory["comments"].append(comment)
        memory["updated_at"] = utcnow()
        return comment

    def delete_memory_comment(
        self, user_id: str, memory_id: str, comment_id: str
    ) -> None:
        """A9 — Yorum silme. Sadece yazarı silebilir; couple üyeliği erişimin
        gerek koşulu, yetkili silme için yeterli değildir.
        """
        memory = self._writable_memory(user_id, memory_id)
        index = next(
            (i for i, c in enumerate(memory["comments"]) if c["id"] == comment_id),
            None,
        )
        if index is None:
            raise HTTPException(status_code=404, detail="Yorum bulunamadı.")
        comment = memory["comments"][index]
        if comment.get("author_id") != user_id:
            raise HTTPException(
                status_code=403,
                detail="Bu yorumu sadece yazan kişi silebilir.",
            )
        memory["comments"].pop(index)
        memory["updated_at"] = utcnow()

    def add_memory_media(
        self, user_id: str, memory_id: str, media: list[dict[str, Any]], *, client_operation_id: str | None = None
    ) -> dict[str, Any]:
        with self._memory_write_lock:
            couple_id = self.get_active_couple_id(user_id)
            request_hash = memory_request_hash("append", user_id, couple_id, {"media": media}, memory_id)
            if client_operation_id:
                replay = self._replay_memory_write(user_id, str(client_operation_id), request_hash)
                if replay is not None:
                    return replay
            memory = self._writable_memory(user_id, memory_id)
            previous_media, previous_updated = list(memory["media"]), memory["updated_at"]
            try:
                result = self._add_memory_media(user_id, memory_id, media)
            except Exception:
                memory["media"], memory["updated_at"] = previous_media, previous_updated
                raise
            if client_operation_id:
                self.memory_write_operations[(user_id, str(client_operation_id))] = {
                    "request_hash": request_hash, "memory_id": memory_id,
                }
            return deepcopy(result)

    def _add_memory_media(self, user_id: str, memory_id: str, media: list[dict[str, Any]]) -> dict[str, Any]:
        memory = self._ensure_memory_access(user_id, memory_id)
        storage_scope_ids = [memory["couple_id"]] if memory.get("couple_id") else [user_id]
        ensure_memory_media_paths(media, scope_ids=storage_scope_ids)
        media = new_memory_media(memory["media"], media)
        # B-011: per-memory toplam media count limiti (30). Append başına 10 olan
        # şema limiti ile birlikte: kullanıcı 30'u aşmak için en az 3 ayrı çağrı
        # yapmalı; her çağrı reddedilir. UI ve storage maliyetini sınırlar.
        if len(memory["media"]) + len(media) > MEMORY_MEDIA_MAX_TOTAL:
            raise HTTPException(
                status_code=400,
                detail=f"Bir anıda en fazla {MEMORY_MEDIA_MAX_TOTAL} medya olabilir.",
            )
        now = utcnow()
        additions = [
            {
                "id": generate_id(),
                "storage_path": item["storage_path"],
                "media_type": item["media_type"],
                "thumbnail_path": item.get("thumbnail_path"),
                "url": item["storage_path"],
                "thumbnail_url": item.get("thumbnail_path"),
                "created_at": now,
            }
            for item in media
        ]
        memory["media"].extend(additions)
        memory["updated_at"] = now
        return memory

    def delete_memory_media(self, user_id: str, memory_id: str, media_id: str) -> dict[str, Any]:
        memory = self._writable_memory(user_id, memory_id)
        media_index = next(
            (i for i, item in enumerate(memory["media"]) if item["id"] == media_id),
            None,
        )
        if media_index is None:
            raise HTTPException(status_code=404, detail="Medya bulunamadı.")

        # Issue 10 guard: bu memory bir bucket completion'da proof ise ve
        # silinmek istenen media bu memory'nin son fotoğrafıysa → 409.
        target = memory["media"][media_index]
        is_proof_for_bucket = any(
            entry.get("proof_memory_id") == memory_id
            for entry in self.bucket_items.values()
        )
        if is_proof_for_bucket and target["media_type"] == "photo":
            remaining_photos = [
                m
                for i, m in enumerate(memory["media"])
                if i != media_index and m["media_type"] == "photo"
            ]
            if not remaining_photos:
                raise HTTPException(
                    status_code=409,
                    detail="Bu fotoğraf bir hedefin kanıtı. Önce hedefi geri al ya da başka bir kanıt seç.",
                )

        memory["media"].pop(media_index)
        memory["updated_at"] = utcnow()
        return {"message": "Media deleted."}

    def memories_map(self, user_id: str) -> list[dict[str, Any]]:
        return [
            {
                "memory_id": memory["id"],
                "latitude": memory["latitude"],
                "longitude": memory["longitude"],
                "caption": memory["text"],
                "happened_at": memory["happened_at"],
            }
            for memory in self.list_memories(user_id, limit=500, offset=0)
            if memory["latitude"] is not None and memory["longitude"] is not None
        ]

    def _storage_usage(self, user_id: str, *, except_id: str | None = None) -> int:
        cutoff = utcnow() - UPLOAD_RESERVATION_TTL
        return sum(
            row["bytes"]
            for key, row in self.storage_uploads.items()
            if row["profile_id"] == user_id
            and key != except_id
            and (row["completed_at"] is not None or row["created_at"] > cutoff)
        )

    def get_upload_owner(self, storage_path: str) -> str:
        row = self.storage_uploads.get(storage_object_id(storage_path) or "")
        if row is None:
            raise upload_not_reserved_error()
        return row["profile_id"]

    def complete_upload(self, storage_path: str, size: int) -> None:
        with self._memory_write_lock:
            object_id = storage_object_id(storage_path)
            row = self.storage_uploads.get(object_id or "")
            if row is None:
                raise upload_not_reserved_error()
            used = self._storage_usage(row["profile_id"], except_id=object_id)
            try:
                ensure_storage_quota(get_settings().storage_quota_mb_per_user, used, size)
            except HTTPException:
                del self.storage_uploads[object_id]
                raise
            row.update(bytes=size, completed_at=utcnow())

    def _release_upload(self, storage_path: str | None) -> None:
        """Silinen nesnenin kotasını geri ver (üretimde dosya silinince yapılır)."""
        object_id = storage_object_id(storage_path or "")
        row = self.storage_uploads.get(object_id or "")
        if row is not None and row["storage_path"] == storage_path:
            del self.storage_uploads[object_id]

    def create_upload_presign(
        self, user_id: str, file_name: str, folder: str, *, content_type: str, content_length: int
    ) -> dict[str, Any]:
        # InMemoryStore dev/test only; file_name Pydantic schema'sında zaten
        # whitelist'leniyor. Yine de path traversal'a karşı son kontrol.
        import re as _re
        if not _re.match(r"^[A-Za-z0-9._\-]{1,200}$", file_name):
            raise HTTPException(status_code=400, detail="Geçersiz dosya adı.")
        couple_id = self.get_active_couple_id(user_id) or user_id
        object_id = generate_id()
        storage_path = f"{folder}/{couple_id}/{object_id}-{file_name}"
        with self._memory_write_lock:
            quota_mb = get_settings().storage_quota_mb_per_user
            ensure_storage_quota(quota_mb, self._storage_usage(user_id), content_length)
            self.storage_uploads[object_id] = {
                "profile_id": user_id,
                "storage_path": storage_path,
                "bytes": content_length,
                "created_at": utcnow(),
                "completed_at": None,
            }
        return {
            # Dev/test deposu gerçek bir bilet üretmez; şeklen aynı yanıtı verir.
            "upload_url": f"http://127.0.0.1:8000/storage/{storage_path}?token=dev",
            "storage_path": storage_path,
            "bucket": folder,
            "token": "dev",
            "expires_in_seconds": 900,
        }

    def list_bucket_items(self, user_id: str, limit: int = 50, offset: int = 0) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        items = [item for item in self.bucket_items.values() if item["couple_id"] == couple_id]
        items.sort(key=lambda item: item["created_at"], reverse=True)
        return items[offset : offset + limit]

    def create_bucket_item(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Önce partnerinle eşleş, sonra hedef ekle.")
        now = utcnow()
        item = {
            "id": generate_id(),
            "couple_id": couple_id,
            "type": payload["type"],
            "title": payload["title"],
            "description": payload.get("description"),
            "target_date": payload.get("target_date"),
            "latitude": payload.get("latitude"),
            "longitude": payload.get("longitude"),
            "status": "planned",
            "created_by": user_id,
            "proof_memory_id": None,
            "completed_at": None,
            "created_at": now,
            "updated_at": now,
        }
        self.bucket_items[item["id"]] = item
        sender_name = self.profiles.get(user_id, {}).get("full_name") or "Partnerin"
        notification = self._create_partner_notification(
            couple_id=couple_id,
            sender_id=user_id,
            preference_key="notify_bucket_activity",
            notification_type="bucket_activity",
            title="Yeni hedef eklendi",
            body=f"{sender_name} yeni bir hedef ekledi.",
        )
        if notification:
            item["_notification"] = notification
        return item

    def _assert_bucket_transition(
        self,
        user_id: str,
        item_id: str,
        *,
        allowed_from: set[str],
        conflict_messages: dict[str, str],
    ) -> dict[str, Any]:
        item = self.bucket_items.get(item_id)
        if not item:
            raise HTTPException(status_code=404, detail="Hedef bulunamadı.")
        if item["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="Bu hedefi düzenleyemezsin.")
        if item["status"] not in allowed_from:
            msg = conflict_messages.get(item["status"], "Bu durum geçişi yapılamaz.")
            raise HTTPException(status_code=409, detail=msg)
        return item

    def update_bucket_item(self, user_id: str, item_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        # J1: boş PATCH no-op.
        if not payload:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        item = self.bucket_items.get(item_id)
        if not item:
            raise HTTPException(status_code=404, detail="Hedef bulunamadı.")
        if item["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="Bu hedefi düzenleyemezsin.")
        # B-014: merkezi whitelist (`_ALLOWED_BUCKET_UPDATE_FIELDS`) + required-key
        # set. Defansif: status alanı Pydantic katmanında elenmiş olmalı; yine de
        # store seviyesinde sessizce yok say (schema-bypass eden çağrılara karşı).
        # Skip-None sweep: nullable alanlar explicit-null ile temizlenebilir;
        # type/title için None = "değiştirme".
        for key, value in payload.items():
            if key not in _ALLOWED_BUCKET_UPDATE_FIELDS:
                continue
            if value is None and key in _BUCKET_UPDATE_REQUIRED_FIELDS:
                continue
            item[key] = value
        item["updated_at"] = utcnow()
        return item

    def complete_bucket_item(self, user_id: str, item_id: str, proof_memory_id: str) -> dict[str, Any]:
        item = self._assert_bucket_transition(
            user_id,
            item_id,
            allowed_from={"planned"},
            conflict_messages={
                "completed": "Bu hedef zaten tamamlandı.",
                "archived": "Arşivlenmiş hedef tamamlanamaz. Önce arşivden çıkar.",
            },
        )
        memory = self._ensure_memory_access(user_id, proof_memory_id)
        # B-016: proof memory couple_id eşleşmesi zorlanır. Solo dönemde
        # oluşturulan (couple_id=null) bir anı, couple bucket item'ına kanıt
        # olarak kabul edilmez — aksi halde anılar farklı görünürlük yüzeyine
        # sızar (couple üyeleri solo anıyı bucket detail'de görür).
        if memory.get("couple_id") != item["couple_id"]:
            raise HTTPException(
                status_code=400,
                detail="Kanıt anı bu bağlantıya ait olmalı. Önce anıyı bağlantıya aktar.",
            )
        has_photo = any(media["media_type"] == "photo" for media in memory["media"])
        if not has_photo:
            raise HTTPException(status_code=400, detail="Hedefi tamamlamak için kanıt fotoğrafı gerekli.")
        now = utcnow()
        item["status"] = "completed"
        item["proof_memory_id"] = proof_memory_id
        item["completed_at"] = now
        item["updated_at"] = now
        return item

    def uncomplete_bucket_item(self, user_id: str, item_id: str) -> dict[str, Any]:
        item = self._assert_bucket_transition(
            user_id,
            item_id,
            allowed_from={"completed"},
            conflict_messages={
                "planned": "Bu hedef zaten planlı.",
                "archived": "Arşivlenmiş hedef geri alınamaz.",
            },
        )
        item["status"] = "planned"
        item["proof_memory_id"] = None
        item["completed_at"] = None
        item["updated_at"] = utcnow()
        return item

    def archive_bucket_item(self, user_id: str, item_id: str) -> dict[str, Any]:
        item = self._assert_bucket_transition(
            user_id,
            item_id,
            allowed_from={"planned"},
            conflict_messages={
                "completed": "Tamamlanmış hedef arşivlenemez. Önce geri al.",
                "archived": "Bu hedef zaten arşivde.",
            },
        )
        item["status"] = "archived"
        item["updated_at"] = utcnow()
        return item

    def unarchive_bucket_item(self, user_id: str, item_id: str) -> dict[str, Any]:
        item = self._assert_bucket_transition(
            user_id,
            item_id,
            allowed_from={"archived"},
            conflict_messages={
                "planned": "Bu hedef zaten aktif.",
                "completed": "Tamamlanmış hedef geri yüklenmez.",
            },
        )
        item["status"] = "planned"
        item["updated_at"] = utcnow()
        return item

    def delete_bucket_item(self, user_id: str, item_id: str) -> None:
        item = self.bucket_items.get(item_id)
        if not item:
            raise HTTPException(status_code=404, detail="Hedef bulunamadı.")
        if item["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="Bu hedefi silemezsin.")
        del self.bucket_items[item_id]

    def list_special_dates(self, user_id: str, limit: int = 50, offset: int = 0) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        dates = [item for item in self.special_dates.values() if item["couple_id"] == couple_id]
        dates.sort(key=lambda item: item["event_date"])
        return dates[offset : offset + limit]

    def create_special_date(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Önce partnerinle eşleş, sonra özel gün ekle.")
        special_date = {
            "id": generate_id(),
            "couple_id": couple_id,
            "title": payload["title"],
            "event_date": payload["event_date"],
            "category": payload["category"],
            "created_at": utcnow(),
        }
        self.special_dates[special_date["id"]] = special_date
        return special_date

    def update_special_date(self, user_id: str, date_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        # J1: boş PATCH no-op.
        if not payload:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        couple_id = self.get_active_couple_id(user_id)
        sd = self.special_dates.get(date_id)
        if not sd or sd["couple_id"] != couple_id:
            raise HTTPException(status_code=404, detail="Özel gün bulunamadı.")
        # B2 store-level cross-field validation: yalnızca event_date değişiyorsa
        # Pydantic mevcut category'yi bilemez. Etkin category = payload['category']
        # varsa o, yoksa mevcut satırınki.
        effective_category = payload.get("category") if payload.get("category") is not None else sd["category"]
        effective_event_date = payload.get("event_date") if payload.get("event_date") is not None else sd["event_date"]
        if (
            effective_category in ("anniversary", "birthday")
            and effective_event_date > date.today()
        ):
            raise HTTPException(
                status_code=400,
                detail="Yıl dönümü ve doğum günü tarihi gelecekte olamaz.",
            )
        # Whitelist: schema-allowed key seti. SpecialDate alanlarının hiçbiri
        # nullable değil; None = "değiştirme".
        _allowed_keys = {"title", "event_date", "category"}
        for key, value in payload.items():
            if key not in _allowed_keys:
                continue
            if value is None:
                continue
            sd[key] = value
        return sd

    def delete_special_date(self, user_id: str, date_id: str) -> None:
        couple_id = self.get_active_couple_id(user_id)
        sd = self.special_dates.get(date_id)
        if not sd or sd["couple_id"] != couple_id:
            raise HTTPException(status_code=404, detail="Özel gün bulunamadı.")
        del self.special_dates[date_id]

    def create_future_capsule(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Önce partnerinle eşleş, sonra zaman kapsülü oluştur.")
        ensure_couple_storage_path(payload.get("media_path"), bucket="capsules", couple_id=couple_id)
        # S-011: API surface "payload" anahtarını kullanır. Schema zaten
        # min_length=8 ile zorunlu kılar; KeyError programcı hatası olur.
        body = payload["payload"]
        # Kontrat karar 2-3: gelen `open_at` (gün) oluşturanın tz'sinde 00:00 alınıp
        # UTC'ye çevrilir; "en erken yarın" min-date kontrolü oluşturanın tz'sine göre.
        creator_timezone = self.profiles.get(user_id, {}).get("timezone")
        open_at = normalize_capsule_open_at(payload["open_at"], creator_timezone)
        capsule = {
            "id": generate_id(),
            "couple_id": couple_id,
            "created_by": user_id,
            "title": payload["title"],
            "payload": body,
            "open_at": open_at,
            "media_path": payload.get("media_path"),
            "status": "locked",
            "created_at": utcnow(),
        }
        self.future_capsules[capsule["id"]] = capsule
        sender_name = self.profiles.get(user_id, {}).get("full_name") or "Partnerin"
        notification = self._create_partner_notification(
            couple_id=couple_id,
            sender_id=user_id,
            preference_key="notify_capsules",
            notification_type="capsule",
            title="Yeni zaman kapsülü",
            body=f"{sender_name} yeni bir zaman kapsülü hazırladı.",
        )
        view = self._capsule_view(capsule, viewer_id=user_id)
        if notification:
            view["_notification"] = notification
        return view

    def _capsule_view(
        self, capsule: dict[str, Any], *, viewer_id: str, include_payload: bool = False
    ) -> dict[str, Any]:
        # DatabaseStore._normalize_capsule paritesi: yalnızca `locked` → `available`
        # yükseltilir; saklı `opened` durumu korunur (aksi halde açılmış kapsül
        # tekrar `available` görünüp payload'ı yeniden açığa çıkarırdı).
        status = capsule["status"]
        if status == "locked" and capsule["open_at"] <= utcnow():
            status = "available"
        # Kontrat karar 1: kapsül kilitliyken oluşturan dışındaki üyeye `title`
        # ağ seviyesinde de None döner (sürpriz sızmasın).
        is_creator = capsule.get("created_by") == viewer_id
        title = capsule["title"] if (status != "locked" or is_creator) else None
        return {
            "id": capsule["id"],
            "title": title,
            "created_by_profile_id": capsule.get("created_by"),
            "open_at": capsule["open_at"],
            "status": status,
            "media_path": capsule.get("media_path"),
            "payload": capsule["payload"] if include_payload and status != "locked" else None,
            "created_at": capsule["created_at"],
        }

    def list_future_capsules(self, user_id: str, limit: int = 50, offset: int = 0) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        capsules = [item for item in self.future_capsules.values() if item["couple_id"] == couple_id]
        capsules.sort(key=lambda item: item["open_at"])
        return [self._capsule_view(item, viewer_id=user_id) for item in capsules[offset : offset + limit]]

    def unlock_future_capsule(self, user_id: str, capsule_id: str) -> dict[str, Any]:
        capsule = self.future_capsules.get(capsule_id)
        if not capsule:
            raise HTTPException(status_code=404, detail="Kapsül bulunamadı.")
        if capsule["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="Bu kapsülü açamazsın.")
        if capsule["open_at"] > utcnow():
            raise HTTPException(status_code=400, detail="Kapsül henüz açılmaya hazır değil.")
        # İdempotent: zaten açılmış kapsülde opened_at'i koru (audit izi).
        if capsule.get("status") != "opened":
            capsule["status"] = "opened"
            capsule.setdefault("opened_at", utcnow())
        return self._capsule_view(capsule, viewer_id=user_id, include_payload=True)

    def _assert_capsule_locked_for_mutation(
        self, capsule: dict[str, Any], *, viewer_id: str, action: str
    ) -> None:
        """Kontrat karar 5 — Kilitli kapsülü yalnızca OLUŞTURAN düzenler/siler;
        açıldıktan (veya açılmaya hazır hale geldikten) sonra kimse.

        Kontrat sırası: önce durum kontrolü (açılmış/hazır → 409), sonra
        oluşturan kontrolü (creator değil → 403). `_capsule_view` runtime'da
        `open_at <= now()` ise `locked` durumunu `available`'a yükseltir;
        burada da "açılmaya hazır" kapsüller kilitsiz sayılır.
        """
        effective_locked = (
            capsule.get("status") == "locked" and capsule["open_at"] > utcnow()
        )
        if not effective_locked:
            if action == "update":
                detail = "Açılmış veya açılmaya hazır kapsül düzenlenemez."
            else:
                detail = "Açılmış veya açılmaya hazır kapsül silinemez."
            raise HTTPException(status_code=409, detail=detail)
        if capsule.get("created_by") != viewer_id:
            if action == "update":
                detail = "Bu kapsülü yalnızca oluşturan düzenleyebilir."
            else:
                detail = "Bu kapsülü yalnızca oluşturan silebilir."
            raise HTTPException(status_code=403, detail=detail)

    def update_future_capsule(
        self, user_id: str, capsule_id: str, payload: dict[str, Any]
    ) -> dict[str, Any]:
        """Kontrat karar 5 — Locked kapsülün title / open_at / media_path düzenlemesi.

        Yalnızca oluşturan düzenleyebilir. Encrypted body (`payload`) ve `status`
        PATCH yüzeyinden hariç (schema extra=forbid).
        """
        if not payload:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        capsule = self.future_capsules.get(capsule_id)
        if not capsule:
            raise HTTPException(status_code=404, detail="Kapsül bulunamadı.")
        if capsule["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="Bu kapsülü düzenleyemezsin.")
        self._assert_capsule_locked_for_mutation(capsule, viewer_id=user_id, action="update")

        if "media_path" in payload:
            ensure_couple_storage_path(
                payload["media_path"], bucket="capsules", couple_id=capsule["couple_id"]
            )
        # Whitelist + skip-None: title/open_at için None="değiştirme";
        # media_path için None="temizle".
        _allowed_keys = {"title", "open_at", "media_path"}
        creator_timezone = self.profiles.get(user_id, {}).get("timezone")
        for key, value in payload.items():
            if key not in _allowed_keys:
                continue
            if value is None and key in {"title", "open_at"}:
                continue
            if key == "open_at":
                # Kontrat karar 2-3: yeni gün de oluşturanın tz'sinde 00:00 → UTC,
                # "en erken yarın" min-date kontrolüne tabi.
                capsule[key] = normalize_capsule_open_at(value, creator_timezone)
                continue
            capsule[key] = value
        return self._capsule_view(capsule, viewer_id=user_id)

    def delete_future_capsule(self, user_id: str, capsule_id: str) -> None:
        """Kontrat karar 5 — Locked kapsülü yalnızca oluşturan siler."""
        capsule = self.future_capsules.get(capsule_id)
        if not capsule:
            raise HTTPException(status_code=404, detail="Kapsül bulunamadı.")
        if capsule["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="Bu kapsülü silemezsin.")
        self._assert_capsule_locked_for_mutation(capsule, viewer_id=user_id, action="delete")
        del self.future_capsules[capsule_id]
        self._release_upload(capsule.get("media_path"))

    def create_nudge(self, user_id: str) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Aktif bağlantı bulunamadı.")
        couple = self.couples[couple_id]
        partner_ids = [mid for mid in couple["member_ids"] if mid != user_id]
        if not partner_ids:
            raise HTTPException(status_code=400, detail="Dürtmek için partnerin gerekli.")
        minute_threshold = utcnow() - timedelta(minutes=1)
        daily_threshold = utcnow() - timedelta(hours=24)
        sender_minute_count = 0
        couple_minute_count = 0
        daily_count = 0
        for entry in self.notifications.get(couple_id, []):
            if entry.get("type") != "think_of_you":
                continue
            created_at = entry.get("created_at")
            if not isinstance(created_at, datetime):
                continue
            if created_at >= minute_threshold:
                couple_minute_count += 1
                sent_by_user = entry.get("sender_profile_id") == user_id or (
                    entry.get("sender_profile_id") is None
                    and entry.get("recipient_profile_id") == partner_ids[0]
                )
                if sent_by_user:
                    sender_minute_count += 1
            if isinstance(created_at, datetime) and created_at >= daily_threshold:
                daily_count += 1
        if (
            sender_minute_count >= NUDGE_PER_SENDER_PER_MINUTE_CAP
            or couple_minute_count >= NUDGE_PER_COUPLE_PER_MINUTE_CAP
        ):
            raise HTTPException(status_code=429, detail="Çok sık dürtüyorsun, biraz bekle.")
        if daily_count >= NUDGE_DAILY_CAP_PER_COUPLE:
            raise HTTPException(
                status_code=429,
                detail="Günlük dürtme limitine ulaşıldı. Yarın tekrar deneyebilirsin.",
            )
        sender_name = self.profiles.get(user_id, {}).get("full_name") or "Partnerin"
        notification = {
            "id": generate_id(),
            "couple_id": couple_id,
            "recipient_profile_id": partner_ids[0],
            "sender_profile_id": user_id,
            "type": "think_of_you",
            "title": "Seni düşünüyorum",
            "body": f"{sender_name} seni düşünüyor.",
            "created_at": utcnow(),
        }
        self.notifications.setdefault(couple_id, []).append(notification)
        return notification

    def get_user_push_tokens(self, user_id: str) -> list[str]:
        return [device["token"] for device in self.devices.get(user_id, [])]

    def remove_push_token(self, token: str) -> None:
        # Expo DeviceNotRegistered vb. kalıcı hata dönen token'ı her kullanıcıdan
        # temizle. DatabaseStore ile parite: token globally unique olduğu için
        # tek bir owner'da bulunur ama defansif olarak tüm owner'larda taranır.
        for owner_id, devices in list(self.devices.items()):
            filtered = [entry for entry in devices if entry.get("token") != token]
            if filtered:
                self.devices[owner_id] = filtered
            else:
                self.devices.pop(owner_id, None)

    def list_pending_notifications(self, limit: int = 50) -> list[dict[str, Any]]:
        pending: list[dict[str, Any]] = []
        for items in self.notifications.values():
            for item in items:
                if item.get("delivered_at") is None:
                    pending.append(item)
        pending.sort(key=lambda item: item.get("created_at") or utcnow())
        return pending[:limit]

    def claim_notification(self, notification_id: str) -> bool:
        """At-most-once: bildirimi yalnızca hâlâ pending ise atomik olarak
        delivered işaretle. True = bu çağrı claim'i aldı (gönderilmeli);
        False = zaten claim'li (başka dispatch aldı, atla).

        InMemoryStore tek process içinde `_redeem_lock` ile serileştirilir;
        DatabaseStore'da `PATCH ... WHERE delivered_at IS NULL` + dönen satır
        kontrolü ile aynı garanti sağlanır.
        """
        with self._redeem_lock:
            for items in self.notifications.values():
                for item in items:
                    if item.get("id") == notification_id:
                        if item.get("delivered_at") is not None:
                            return False
                        item["delivered_at"] = utcnow()
                        return True
        return False

    def mark_notification_delivered(self, notification_id: str) -> None:
        delivered_at = utcnow()
        for items in self.notifications.values():
            for item in items:
                if item.get("id") == notification_id:
                    item["delivered_at"] = delivered_at
                    return

    def unmark_notification_delivered(self, notification_id: str) -> None:
        # Claim geri alma: geçici push hatasında bildirim yeniden pending'e döner.
        for items in self.notifications.values():
            for item in items:
                if item.get("id") == notification_id:
                    item["delivered_at"] = None
                    return

    def build_dashboard(self, user_id: str) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            memories = [
                item
                for item in self.memories.values()
                if item.get("couple_id") is None and item.get("owner_id") == user_id
            ]
            memories.sort(key=lambda item: item["happened_at"], reverse=True)
            last_memory = memories[0] if memories else None
            return {
                "couple_id": None,
                "relationship_counter": None,
                "next_countdowns": [],
                "last_memory_preview": last_memory["text"] if last_memory else None,
                "notifications": [],
            }
        couple = self.couples[couple_id]
        relationship_counter = None
        start_date = couple.get("relationship_start_date")
        if start_date:
            # B-033 + yıl/ay/gün ayrıştırması: ortak helper, DatabaseStore ile aynı.
            relationship_counter = build_relationship_counter(start_date, utcnow())

        today = date.today()
        dates = [item for item in self.special_dates.values() if item["couple_id"] == couple_id]
        cards: list[CountdownCard] = []
        for item in dates:
            payload = compute_countdown(item, today)
            if payload is None:
                continue
            cards.append(CountdownCard(**payload))
        cards.sort(key=lambda card: card.days_until)
        memories = [item for item in self.memories.values() if item["couple_id"] == couple_id]
        memories.sort(key=lambda item: item["happened_at"], reverse=True)
        last_memory = memories[0] if memories else None
        return {
            "couple_id": couple_id,
            "relationship_counter": relationship_counter,
            "next_countdowns": cards[:5],
            "last_memory_preview": last_memory["text"] if last_memory else None,
            "notifications": self.notifications.get(couple_id, [])[-5:],
        }


DEV_STORE = InMemoryStore(
    profiles={},
    devices={},
    invites={},
    couples={},
    memories={},
    bucket_items={},
    special_dates={},
    future_capsules={},
    notifications={},
)


DATABASE_STORE = None


def get_store() -> StoreProtocol:
    """Aktif veri deposunu döndür.

    `DATABASE_URL` tanımlıysa üretim deposu (PostgreSQL + disk) kullanılır;
    tanımlı değilse yalnızca geliştirme/test için bellek içi depo döner.
    """
    global DATABASE_STORE

    settings = get_settings()
    if settings.database_url:
        if DATABASE_STORE is None:
            from app.services.db_store import DatabaseStore

            DATABASE_STORE = DatabaseStore(settings)
        return DATABASE_STORE
    if settings.is_production:
        # Production guard: InMemoryStore fallback yasak. DATABASE_URL eksikse
        # Settings doğrulaması zaten başlatmayı reddetmeli — buraya ulaşıldıysa
        # yapılandırma tutarsız demektir.
        raise RuntimeError(
            "Production ortamında DATABASE_URL zorunludur; InMemoryStore kullanılamaz."
        )
    return DEV_STORE
