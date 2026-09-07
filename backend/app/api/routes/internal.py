"""Zamanlanmış işler için iç uçlar.

Bu uçlar kullanıcıya açık değildir: yalnızca `X-Internal-Job-Token` başlığıyla
çağrılabilir ve dışarıya kapalı ağdan (scheduler container'ı) tetiklenir.

Eskiden bu işleri veritabanının içinden pg_cron çalıştırıyordu. Artık zamanlama
uygulama tarafında: iş mantığı aynı yerde kaldı, tetikleyici dışarı çıktı.
Böylece işler loglanabilir, elle tekrar çalıştırılabilir ve hata verdiğinde
görünür olur.
"""

from __future__ import annotations

import logging
from datetime import date

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_data_store, require_internal_job_token
from app.services.notifications import dispatch_pending_notifications
from app.services.store import StoreProtocol

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/internal", tags=["internal"])


@router.post("/notifications/dispatch", response_model=dict[str, int])
async def dispatch_notifications(
    _: None = Depends(require_internal_job_token),
    limit: int = Query(default=50, ge=1, le=500),
    store: StoreProtocol = Depends(get_data_store),
) -> dict[str, int]:
    """Kuyruktaki bildirimleri cihazlara gönder."""
    return {"dispatched": dispatch_pending_notifications(store, limit=limit)}


@router.post("/jobs/nostalgia", response_model=dict[str, int])
async def run_nostalgia(
    _: None = Depends(require_internal_job_token),
    run_date: date | None = Query(default=None),
    store: StoreProtocol = Depends(get_data_store),
) -> dict[str, int]:
    """Bir yıl önce bugün yaşanan anılar için bildirim kuyruğa ekle."""
    queued = store.queue_nostalgia_notifications(run_date or date.today())
    logger.info("job_nostalgia queued=%s", queued)
    return {"queued": queued}


@router.post("/jobs/unlock-capsules", response_model=dict[str, int])
async def run_unlock_capsules(
    _: None = Depends(require_internal_job_token),
    store: StoreProtocol = Depends(get_data_store),
) -> dict[str, int]:
    """Açılma zamanı gelmiş zaman kapsüllerini açılabilir yap."""
    unlocked = store.unlock_due_capsules()
    logger.info("job_unlock_capsules unlocked=%s", unlocked)
    return {"unlocked": unlocked}


@router.post("/jobs/cleanup-invites", response_model=dict[str, int])
async def run_cleanup_invites(
    _: None = Depends(require_internal_job_token),
    retention_days: int = Query(default=7, ge=1, le=365),
    store: StoreProtocol = Depends(get_data_store),
) -> dict[str, int]:
    """Süresi çoktan geçmiş, kabul edilmemiş eşleşme davetlerini sil."""
    removed = store.cleanup_expired_invites(retention_days)
    logger.info("job_cleanup_invites removed=%s", removed)
    return {"removed": removed}


@router.post("/jobs/cleanup-orphan-storage", response_model=dict[str, int])
async def run_cleanup_orphan_storage(
    _: None = Depends(require_internal_job_token),
    older_than_hours: int = Query(default=24, ge=1, le=8760),
    store: StoreProtocol = Depends(get_data_store),
) -> dict[str, int]:
    """Hiçbir kayda bağlı olmayan eski yükleme dosyalarını temizle."""
    removed = store.cleanup_orphan_storage(older_than_hours)
    logger.info("job_cleanup_orphan_storage removed=%s", removed)
    return {"removed": removed}


@router.post("/jobs/purge-auth-tokens", response_model=dict[str, int])
async def run_purge_auth_tokens(
    _: None = Depends(require_internal_job_token),
    store: StoreProtocol = Depends(get_data_store),
) -> dict[str, int]:
    """Süresi dolmuş oturum ve e-posta token'larını sil."""
    removed = store.purge_expired_auth_tokens()
    logger.info("job_purge_auth_tokens removed=%s", removed)
    return {"removed": removed}
