"""İki depoyu da aynı senaryodan geçiren testlerin ortak kurulumu.

`any_store` her testi önce `InMemoryStore`, sonra gerçek PostgreSQL üzerindeki
`DatabaseStore` ile koşar. `TEST_DATABASE_URL` yoksa yalnızca ikincisi atlanır.
Her test kendi benzersiz kullanıcılarını açar; tablolar boşaltılmaz.
"""

from __future__ import annotations

import os
import threading
import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import timedelta
from typing import Any
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from psycopg import sql

from app.api.deps import get_data_store, get_mailer
from app.api.rate_limit import limiter
from app.api.routes import storage as storage_routes
from app.core.config import get_settings
from app.main import create_app
from app.services.auth import create_access_token, hash_password
from app.services.mail import Mailer
from app.services.store import InMemoryStore

SECRET = "test-secret-" + "x" * 32
PASSWORD = "cok-gizli-sifre"
_PASSWORD_HASH = hash_password(PASSWORD)


@pytest.fixture
def security_env(monkeypatch: pytest.MonkeyPatch, tmp_path) -> Iterator[pytest.MonkeyPatch]:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "false")
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "false")
    monkeypatch.setenv("JWT_SECRET", SECRET)
    monkeypatch.setenv("STORAGE_SIGNING_SECRET", SECRET)
    monkeypatch.setenv("STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("STORAGE_MIN_FREE_MB", "0")
    monkeypatch.setenv("PUBLIC_API_BASE_URL", "http://testserver")
    monkeypatch.setenv("RESEND_API_KEY", "")
    get_settings.cache_clear()
    limiter.reset()
    yield monkeypatch
    get_settings.cache_clear()


def _memory_store() -> InMemoryStore:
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
def db_store(security_env: pytest.MonkeyPatch):
    url = os.getenv("TEST_DATABASE_URL", "").strip()
    if not url:
        pytest.skip("TEST_DATABASE_URL tanımlı değil.")
    import scripts.migrate as migrate
    from app.services.db_store import DatabaseStore

    migrate.run(url)
    security_env.setenv("DATABASE_URL", url)
    get_settings.cache_clear()
    store = DatabaseStore(get_settings())
    yield store
    store.db.close()


@pytest.fixture(params=["memory", "db"])
def any_store(request: pytest.FixtureRequest, security_env: pytest.MonkeyPatch):
    return _memory_store() if request.param == "memory" else request.getfixturevalue("db_store")


class RecordingMailer(Mailer):
    """Gerçek şablonları kurar, ağa çıkmaz."""

    def __init__(self) -> None:
        super().__init__(get_settings())
        self.sent: list[dict[str, str]] = []

    def _send(self, **message: str) -> bool:
        self.sent.append(message)
        return True


@pytest.fixture
def mailer(security_env: pytest.MonkeyPatch) -> RecordingMailer:
    return RecordingMailer()


def make_client(store: Any, mailer: Mailer, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    app = create_app()
    app.dependency_overrides[get_data_store] = lambda: store
    app.dependency_overrides[get_mailer] = lambda: mailer
    monkeypatch.setattr(storage_routes, "get_store", lambda: store)
    return TestClient(app)


@pytest.fixture
def client(any_store, mailer: RecordingMailer, security_env: pytest.MonkeyPatch) -> TestClient:
    return make_client(any_store, mailer, security_env)


def make_user(store: Any, name: str) -> str:
    email = f"{name.lower()}-{uuid4().hex[:12]}@example.com"
    user_id = str(store.create_user(email, _PASSWORD_HASH)["id"])
    store.ensure_profile(user_id, email, name)
    return user_id


def pair(store: Any, first: str, second: str) -> str:
    invite = store.create_pair_invite(first, store.get_profile(second)["email"])
    return store.redeem_pair_invite(second, invite["code"])["id"]


def separated_couple(store: Any) -> tuple[str, str]:
    alice, bob = make_user(store, "Alice"), make_user(store, "Bob")
    pair(store, alice, bob)
    store.update_couple(alice, {"status": "archived"})
    return alice, bob


def accept(store: Any, user_id: str) -> dict[str, Any]:
    """Uygulamanın yaptığı gibi: ekranda görünen isteğin çiftini kabul et."""
    return store.accept_restore_request(user_id, store.get_restorable_couple(user_id)["archived_couple_id"])


def decline(store: Any, user_id: str) -> dict[str, Any]:
    return store.decline_restore_request(user_id, store.get_restorable_couple(user_id)["archived_couple_id"])


def auth(store: Any, user_id: str) -> dict[str, str]:
    user = store.get_user_by_id(user_id)
    token = create_access_token(user_id, secret=SECRET, ttl_minutes=30, session_version=user["session_version"])
    return {"Authorization": f"Bearer {token}"}


def error_code(call: Callable[..., Any], *args: Any, **kwargs: Any) -> int | None:
    """Çağrının HTTP hata kodu; başarılıysa None."""
    try:
        call(*args, **kwargs)
    except HTTPException as exc:
        return exc.status_code
    return None


def travel(store: Any, user_id: str, elapsed: timedelta) -> None:
    """`elapsed` geçmiş gibi, kişinin istek ve yükleme anlarını geriye al."""
    if isinstance(store, InMemoryStore):
        rows = [
            *(row for row in store.restore_requests.values() if user_id in row.values()),
            *(row for row in store.storage_uploads.values() if row["profile_id"] == user_id),
        ]
        for row in rows:
            for key in ("created_at", "expires_at", "responded_at", "completed_at"):
                if row.get(key) is not None:
                    row[key] -= elapsed
        return
    store.db.execute(
        sql.SQL(
            "update couple_restore_requests set created_at = created_at - %s, expires_at = expires_at - %s, "
            "responded_at = responded_at - %s where %s in (requester_profile_id, responder_profile_id)"
        ),
        [elapsed, elapsed, elapsed, user_id],
    )
    store.db.execute(
        sql.SQL("update storage_uploads set created_at = created_at - %s where profile_id = %s"), [elapsed, user_id]
    )


@contextmanager
def _locked(store: Any, *profile_ids: str) -> Iterator[None]:
    if isinstance(store, InMemoryStore):
        with store._redeem_lock, store._memory_write_lock:
            yield
            time.sleep(0.05)
        return
    with store.db.transaction():
        store._lock_profiles(*profile_ids)
        yield
        # Rakiplerin hepsi kilitte bekler hale gelmeden bırakma: yarış gerçekten yaşansın.
        waiting = sql.SQL(
            "select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'"
        )
        deadline = time.monotonic() + 10
        while store.db.fetch_value(waiting) < 2:
            assert time.monotonic() < deadline, "rakip işlemler kilide ulaşmadı"
            time.sleep(0.02)
            store.db.fetch_value(sql.SQL("select 1 from pg_stat_clear_snapshot()"))


def race(store: Any, locked_profiles: list[str], *calls: Callable[[], Any]) -> list[int | None]:
    """Çağrıları aynı kilidin önünde biriktirip birlikte serbest bırak; hata kodlarını döndür."""
    started = threading.Barrier(len(calls) + 1)

    def run(call: Callable[[], Any]) -> int | None:
        started.wait(timeout=10)
        return error_code(call)

    with ThreadPoolExecutor(len(calls)) as pool:
        with _locked(store, *locked_profiles):
            futures = [pool.submit(run, call) for call in calls]
            started.wait(timeout=10)
        return [future.result(timeout=20) for future in futures]
