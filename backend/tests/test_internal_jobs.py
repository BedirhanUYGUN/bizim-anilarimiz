"""İç iş uçları ve scheduler zamanlaması."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.api.deps import get_data_store
from app.api.rate_limit import limiter
from app.core.config import get_settings
from app.main import create_app
from app.services.store import InMemoryStore
from scripts.scheduler import JOBS, Job

TOKEN = "internal-" + "x" * 32

_JOB_PATHS = [
    "/internal/notifications/dispatch",
    "/internal/jobs/nostalgia",
    "/internal/jobs/unlock-capsules",
    "/internal/jobs/cleanup-invites",
    "/internal/jobs/cleanup-orphan-storage",
    "/internal/jobs/purge-auth-tokens",
]


@pytest.fixture(autouse=True)
def reset_rate_limiter() -> None:
    limiter.reset()


@pytest.fixture
def store() -> InMemoryStore:
    return InMemoryStore(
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


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, store: InMemoryStore) -> TestClient:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("INTERNAL_JOB_TOKEN", TOKEN)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_data_store] = lambda: store
    yield TestClient(app)
    get_settings.cache_clear()


@pytest.mark.parametrize("path", _JOB_PATHS)
def test_job_requires_token(client: TestClient, path: str) -> None:
    assert client.post(path).status_code == 403


@pytest.mark.parametrize("path", _JOB_PATHS)
def test_job_rejects_wrong_token(client: TestClient, path: str) -> None:
    response = client.post(path, headers={"X-Internal-Job-Token": "yanlis-token"})
    assert response.status_code == 403


@pytest.mark.parametrize("path", _JOB_PATHS)
def test_job_runs_with_token(client: TestClient, path: str) -> None:
    response = client.post(path, headers={"X-Internal-Job-Token": TOKEN})
    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert isinstance(next(iter(body.values())), int)


def test_unconfigured_token_makes_jobs_unavailable(monkeypatch: pytest.MonkeyPatch, store) -> None:
    """Token tanımlı değilse iş uçları hiç çalışmaz (503), açık kalmaz."""
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("INTERNAL_JOB_TOKEN", "")
    monkeypatch.delenv("DATABASE_URL", raising=False)
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_data_store] = lambda: store
    try:
        client = TestClient(app)
        response = client.post(
            "/internal/jobs/nostalgia", headers={"X-Internal-Job-Token": TOKEN}
        )
        assert response.status_code == 503
    finally:
        get_settings.cache_clear()


def test_nostalgia_queues_year_old_memories(client: TestClient, store: InMemoryStore) -> None:
    from app.services.auth import hash_password

    alice = store.create_user("alice@example.com", hash_password("cok-gizli-sifre"))
    bob = store.create_user("bob@example.com", hash_password("cok-gizli-sifre"))
    store.ensure_profile(str(alice["id"]), "alice@example.com", "Alice")
    store.ensure_profile(str(bob["id"]), "bob@example.com", "Bob")
    invite = store.create_pair_invite(str(alice["id"]), "bob@example.com")
    store.redeem_pair_invite(str(bob["id"]), invite["code"])

    happened = datetime.now(timezone.utc) - timedelta(days=365)
    store.create_memory(str(alice["id"]), {"text": "bir yıl önce", "happened_at": happened})

    response = client.post(
        "/internal/jobs/nostalgia",
        params={"run_date": happened.date().replace(year=happened.year + 1).isoformat()},
        headers={"X-Internal-Job-Token": TOKEN},
    )
    assert response.status_code == 200
    assert response.json()["queued"] == 2  # her iki üye için birer bildirim


def test_nostalgia_is_idempotent(client: TestClient, store: InMemoryStore) -> None:
    from app.services.auth import hash_password

    alice = store.create_user("alice@example.com", hash_password("cok-gizli-sifre"))
    bob = store.create_user("bob@example.com", hash_password("cok-gizli-sifre"))
    store.ensure_profile(str(alice["id"]), "alice@example.com", "Alice")
    store.ensure_profile(str(bob["id"]), "bob@example.com", "Bob")
    invite = store.create_pair_invite(str(alice["id"]), "bob@example.com")
    store.redeem_pair_invite(str(bob["id"]), invite["code"])
    happened = datetime.now(timezone.utc) - timedelta(days=365)
    store.create_memory(str(alice["id"]), {"text": "bir yıl önce", "happened_at": happened})

    run_date = happened.date().replace(year=happened.year + 1).isoformat()
    headers = {"X-Internal-Job-Token": TOKEN}
    first = client.post("/internal/jobs/nostalgia", params={"run_date": run_date}, headers=headers)
    second = client.post("/internal/jobs/nostalgia", params={"run_date": run_date}, headers=headers)

    assert first.json()["queued"] == 2
    # İkinci koşumda tekrar üretilmez.
    assert second.json()["queued"] == 0


def test_unlock_capsules_marks_due_ones(client: TestClient, store: InMemoryStore) -> None:
    from datetime import date

    from app.services.auth import hash_password

    alice = store.create_user("alice@example.com", hash_password("cok-gizli-sifre"))
    bob = store.create_user("bob@example.com", hash_password("cok-gizli-sifre"))
    store.ensure_profile(str(alice["id"]), "alice@example.com", "Alice")
    store.ensure_profile(str(bob["id"]), "bob@example.com", "Bob")
    invite = store.create_pair_invite(str(alice["id"]), "bob@example.com")
    store.redeem_pair_invite(str(bob["id"]), invite["code"])
    capsule = store.create_future_capsule(
        str(alice["id"]),
        {"title": "Mektup", "payload": "gizli mesaj", "open_at": date.today() + timedelta(days=5)},
    )
    store.future_capsules[capsule["id"]]["open_at"] = datetime.now(timezone.utc) - timedelta(minutes=1)

    response = client.post("/internal/jobs/unlock-capsules", headers={"X-Internal-Job-Token": TOKEN})
    assert response.json()["unlocked"] == 2  # iki uyeye birer bildirim
    # İkinci koşum yeniden açmaz.
    assert client.post(
        "/internal/jobs/unlock-capsules", headers={"X-Internal-Job-Token": TOKEN}
    ).json()["unlocked"] == 0


def test_purge_auth_tokens_removes_only_expired(client: TestClient, store: InMemoryStore) -> None:
    from app.services.auth import hash_opaque_token, hash_password, utcnow

    user = store.create_user("alice@example.com", hash_password("cok-gizli-sifre"))
    store.create_refresh_token(str(user["id"]), hash_opaque_token("eski"), utcnow() - timedelta(days=1))
    store.create_refresh_token(str(user["id"]), hash_opaque_token("yeni"), utcnow() + timedelta(days=1))

    response = client.post("/internal/jobs/purge-auth-tokens", headers={"X-Internal-Job-Token": TOKEN})
    assert response.json()["removed"] == 1
    assert store.get_refresh_token(hash_opaque_token("yeni")) is not None


# ---------------------------------------------------------------------------
# Scheduler zamanlaması
# ---------------------------------------------------------------------------


def _registered_paths(app) -> set[str]:
    """Uygulamanın yayınladığı tüm yolları döndür.

    `app.routes` FastAPI sürümüne göre şekil değiştiriyor (dahil edilen
    router'lar sarmalanabiliyor); OpenAPI şeması ise kararlı ve önekleri
    çözülmüş halde veriyor.
    """
    return set(app.openapi().get("paths", {}))


def test_every_job_has_a_route() -> None:
    """Scheduler'ın çağırdığı her yol gerçekten var olmalı."""
    paths = _registered_paths(create_app())
    # Yardımcının gerçekten yol bulduğundan emin ol; boş küme testi sessizce
    # anlamsız hale getirirdi.
    assert "/health" in paths
    for job in JOBS:
        assert job.path in paths, f"{job.name} icin route yok: {job.path}"


def test_interval_job_next_run() -> None:
    job = Job("test", "/x", every_minutes=15)
    now = datetime(2026, 9, 6, 10, 0, tzinfo=timezone.utc)
    assert job.next_run(now) == datetime(2026, 9, 6, 10, 15, tzinfo=timezone.utc)


def test_daily_job_next_run_is_tomorrow_when_time_passed() -> None:
    job = Job("test", "/x", daily_at=(0, 15))
    now = datetime(2026, 9, 6, 10, 0, tzinfo=timezone.utc)
    assert job.next_run(now) == datetime(2026, 9, 7, 0, 15, tzinfo=timezone.utc)


def test_daily_job_next_run_is_today_when_time_ahead() -> None:
    job = Job("test", "/x", daily_at=(23, 30))
    now = datetime(2026, 9, 6, 10, 0, tzinfo=timezone.utc)
    assert job.next_run(now) == datetime(2026, 9, 6, 23, 30, tzinfo=timezone.utc)


def test_schedule_matches_previous_cron_plan() -> None:
    """Zamanlar pg_cron döneminden birebir devralındı."""
    by_name = {job.name: job for job in JOBS}
    assert by_name["notifications-dispatch"].every_minutes == 5
    assert by_name["unlock-capsules"].every_minutes == 15
    assert by_name["nostalgia"].daily_at == (0, 15)
    assert by_name["cleanup-orphan-storage"].daily_at == (2, 45)
    assert by_name["cleanup-invites"].daily_at == (3, 30)
