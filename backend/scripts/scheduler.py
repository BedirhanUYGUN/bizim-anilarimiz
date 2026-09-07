"""Zamanlanmış işleri tetikleyen küçük süreç.

pg_cron'un yerini alır. Kendi container'ında çalışır, iç ağdan API'nin
`/internal/jobs/*` uçlarını çağırır ve sonucu loglar. Zamanlama listesi
aşağıda tek yerde durur.

Neden ayrı bir süreç:
  * API birden çok kopya çalıştırılabilir; zamanlama tek kopyada kalmalı.
  * İş uzun sürerse istek trafiğini etkilemez.
  * Başarısızlık container log'unda görünür ve elle tekrar tetiklenebilir.

Saatler sunucunun UTC saatine göredir (container TZ=UTC).
"""

from __future__ import annotations

import logging
import os
import signal
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import httpx

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s scheduler %(message)s",
)
logger = logging.getLogger("scheduler")


@dataclass(frozen=True)
class Job:
    name: str
    path: str
    #: Sabit dakika aralığı (dakika) ya da günün belirli bir saati (saat, dakika).
    every_minutes: int | None = None
    daily_at: tuple[int, int] | None = None

    def next_run(self, after: datetime) -> datetime:
        if self.every_minutes is not None:
            return after + timedelta(minutes=self.every_minutes)
        assert self.daily_at is not None
        hour, minute = self.daily_at
        candidate = after.replace(hour=hour, minute=minute, second=0, microsecond=0)
        if candidate <= after:
            candidate += timedelta(days=1)
        return candidate


#: pg_cron'daki zamanlamaların birebir karşılığı.
JOBS: tuple[Job, ...] = (
    Job("notifications-dispatch", "/internal/notifications/dispatch", every_minutes=5),
    Job("unlock-capsules", "/internal/jobs/unlock-capsules", every_minutes=15),
    Job("nostalgia", "/internal/jobs/nostalgia", daily_at=(0, 15)),
    Job("cleanup-orphan-storage", "/internal/jobs/cleanup-orphan-storage", daily_at=(2, 45)),
    Job("cleanup-invites", "/internal/jobs/cleanup-invites", daily_at=(3, 30)),
    Job("purge-auth-tokens", "/internal/jobs/purge-auth-tokens", daily_at=(3, 45)),
)

_stopping = False


def _handle_stop(signum, _frame) -> None:
    global _stopping
    logger.info("durdurma sinyali alindi (%s); dongu kapatiliyor", signum)
    _stopping = True


def _run_job(client: httpx.Client, job: Job, base_url: str, token: str) -> None:
    started = time.perf_counter()
    try:
        response = client.post(
            f"{base_url}{job.path}",
            headers={"X-Internal-Job-Token": token},
            timeout=120.0,
        )
    except httpx.HTTPError as exc:
        logger.warning("job_failed name=%s error=%s", job.name, exc)
        return
    duration_ms = round((time.perf_counter() - started) * 1000)
    if response.is_success:
        logger.info("job_ok name=%s sonuc=%s sure_ms=%s", job.name, response.text.strip(), duration_ms)
    else:
        logger.warning(
            "job_failed name=%s status=%s body=%s sure_ms=%s",
            job.name,
            response.status_code,
            response.text[:200],
            duration_ms,
        )


def _wait_for_api(client: httpx.Client, base_url: str, timeout_seconds: int = 120) -> bool:
    """API ayağa kalkana kadar bekle; kalkmazsa False."""
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline and not _stopping:
        try:
            if client.get(f"{base_url}/health", timeout=5.0).is_success:
                return True
        except httpx.HTTPError:
            pass
        time.sleep(2)
    return False


def main() -> int:
    base_url = os.getenv("INTERNAL_API_BASE_URL", "http://api:8000").rstrip("/")
    token = os.getenv("INTERNAL_JOB_TOKEN", "").strip()
    if not token:
        logger.error("INTERNAL_JOB_TOKEN tanimli degil; scheduler baslatilamaz.")
        return 2

    signal.signal(signal.SIGTERM, _handle_stop)
    signal.signal(signal.SIGINT, _handle_stop)

    with httpx.Client() as client:
        if not _wait_for_api(client, base_url):
            logger.error("API %s adresinde ayaga kalkmadi; scheduler cikiyor.", base_url)
            return 1

        now = datetime.now(timezone.utc)
        schedule = {job.name: job.next_run(now) for job in JOBS}
        logger.info(
            "scheduler basladi; %d is kayitli: %s",
            len(JOBS),
            ", ".join(f"{job.name}@{schedule[job.name].isoformat()}" for job in JOBS),
        )

        while not _stopping:
            now = datetime.now(timezone.utc)
            for job in JOBS:
                if schedule[job.name] <= now:
                    _run_job(client, job, base_url, token)
                    schedule[job.name] = job.next_run(datetime.now(timezone.utc))
            # Bir dakikalık çözünürlük yeterli; en sık iş 5 dakikada bir.
            for _ in range(60):
                if _stopping:
                    break
                time.sleep(1)

    logger.info("scheduler durdu")
    return 0


if __name__ == "__main__":
    sys.exit(main())
