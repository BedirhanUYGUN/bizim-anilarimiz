"""Bağlantıyı geri açma isteğinin iki depo için ortak kuralları.

Satırlar tek bir çifte aittir ve `couple_restore_requests` tablosunun kolon
adlarını taşır. Süre kararları burada verilir; `now` değerini depo kendi
saatinden geçirir.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from fastapi import HTTPException

RESTORE_REQUEST_TTL = timedelta(days=14)
RESTORE_DECLINE_COOLDOWN = timedelta(days=30)
RESTORE_REQUEST_INTERVAL = timedelta(days=7)


def restore_consent_required_error() -> HTTPException:
    # Yayındaki eski mobil sürüm bu metni olduğu gibi gösterir.
    return HTTPException(
        status_code=409,
        detail="Geri bağlanmak için eski partnerinin onayı gerekiyor. "
        "Uygulamayı güncelleyip istek gönderebilirsin.",
    )


def restore_consent_not_needed_error() -> HTTPException:
    return HTTPException(
        status_code=409, detail="Eski partnerinin hesabı artık yok. Bağlantıyı onay beklemeden geri yükleyebilirsin."
    )


def restore_request_not_found_error() -> HTTPException:
    return HTTPException(status_code=404, detail="Yanıt bekleyen bir istek bulunamadı.")


def restore_request_stale_error() -> HTTPException:
    return HTTPException(status_code=409, detail="Bu istek artık geçerli değil. Güncel durumu kontrol et.")


def pending_restore_request(rows: list[dict[str, Any]], now: datetime) -> dict[str, Any] | None:
    """Süresi dolmamış bekleyen istek; süresi dolan `pending` satır yok sayılır."""
    return next((row for row in rows if row["status"] == "pending" and row["expires_at"] > now), None)


def _active_decline(rows: list[dict[str, Any]], user_id: str, now: datetime) -> dict[str, Any] | None:
    declines = [
        row
        for row in rows
        if row["status"] == "declined"
        and row["requester_profile_id"] == user_id
        and row["responded_at"] + RESTORE_DECLINE_COOLDOWN > now
    ]
    return max(declines, key=lambda row: row["responded_at"], default=None)


def restore_request_view(rows: list[dict[str, Any]], user_id: str, now: datetime) -> dict[str, Any] | None:
    """İsteğin `user_id` tarafından görünen hali. Ret yalnızca gönderene döner."""
    pending = pending_restore_request(rows, now)
    row = pending or _active_decline(rows, user_id, now)
    if row is None:
        return None
    return {
        "direction": "outgoing" if row["requester_profile_id"] == user_id else "incoming",
        "status": row["status"],
        "created_at": row["created_at"],
        "expires_at": row["expires_at"],
        "retry_after": None if pending else row["responded_at"] + RESTORE_DECLINE_COOLDOWN,
    }


def ensure_restore_request_allowed(rows: list[dict[str, Any]], user_id: str, now: datetime) -> None:
    pending = pending_restore_request(rows, now)
    if pending is not None:
        if pending["requester_profile_id"] == user_id:
            raise HTTPException(status_code=409, detail="Zaten yanıt bekleyen bir isteğin var.")
        raise HTTPException(
            status_code=409, detail="Eski partnerin sana zaten istek göndermiş. Önce o isteği yanıtla."
        )
    if _active_decline(rows, user_id, now) is not None:
        raise HTTPException(
            status_code=429, detail="İsteğin reddedildi. Ret tarihinden 30 gün sonra yeniden gönderebilirsin."
        )
    if any(
        row["requester_profile_id"] == user_id and row["created_at"] + RESTORE_REQUEST_INTERVAL > now for row in rows
    ):
        raise HTTPException(
            status_code=429, detail="7 günde en fazla bir istek gönderebilirsin. Lütfen daha sonra tekrar dene."
        )
