"""Yükleme bileti, dosya imzası, kota, disk koruması ve dışa aktarma sınırları."""

from __future__ import annotations

import asyncio
import io
import os
import shutil
import threading
import time
import zipfile
from collections import namedtuple
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
import pytest
from conftest import auth, error_code, make_client, make_user, pair, race, travel
from psycopg import sql

from app.api.routes import memories as memories_routes
from app.core.config import get_settings
from app.services import storage as storage_service
from app.services.storage import (
    StorageTooLargeError,
    UploadSupersededError,
    sniff_content_type,
    storage_object_id,
)

JPEG = b"\xff\xd8\xff\xe0" + b"j" * 60
PNG = b"\x89PNG\r\n\x1a\n" + b"p" * 60
WEBP = b"RIFF\x00\x00\x00\x00WEBP" + b"w" * 60
MP4 = b"\x00\x00\x00\x18ftypmp42" + b"m" * 60
MOV = b"\x00\x00\x00\x14ftypqt  " + b"q" * 60
HEIC = b"\x00\x00\x00\x18ftypheic" + b"h" * 60
#: Yazma katmanını kota kaydı olmadan sınayan testler için.
_NO_QUOTA = {"owner_id": "alice", "complete": lambda _size: None}
KB = 1024
MB = 1024 * KB


@pytest.fixture
def db_client(db_store, mailer, security_env):
    """Dosya uçları gerçek diskle çalışır; bellek deposunun dosyası yoktur."""
    return make_client(db_store, mailer, security_env)


def _set_env(monkeypatch, store, **values: str) -> None:
    for name, value in values.items():
        monkeypatch.setenv(name, value)
    get_settings.cache_clear()
    if hasattr(store, "settings"):
        store.settings = get_settings()


def _presign(client, headers, name="foto.jpg", content_type="image/jpeg", size=len(JPEG), folder="memories"):
    return client.post(
        "/uploads/presign",
        json={"file_name": name, "content_type": content_type, "content_length": size, "folder": folder},
        headers=headers,
    )


def _put(client, ticket: dict, body, content_type: str | None = "image/jpeg"):
    url = urlsplit(ticket["upload_url"])
    headers = {"Content-Type": content_type} if content_type else {}
    return client.put(f"{url.path}?{url.query}", content=body, headers=headers)


def _files(store) -> list[str]:
    return [path.name for path in Path(store.storage.root).rglob("*") if path.is_file()]


def _reserve(store, user_id: str, size: int) -> dict:
    return store.create_upload_presign(user_id, "foto.jpg", "memories", content_type="image/jpeg", content_length=size)


# --- Bilet ve içerik denetimi -----------------------------------------------


@pytest.mark.parametrize(
    "name,content_type,stored",
    [
        ("a.jpg", "image/jpeg", "a.jpg"),
        ("a.JPEG", "image/jpeg", "a.JPEG"),
        ("a.heif", "image/heic", "a.heif"),
        ("a.mov", "video/quicktime", "a.mov"),
        # Yayındaki eski sürüm uzantısız ad ya da türle uyuşmayan uzantı gönderebilir.
        ("media_1700000000000", "image/jpeg", "media_1700000000000.jpg"),
        ("avatar_1.jpg", "image/webp", "avatar_1.webp"),
        ("foto.2024", "image/jpeg", "foto.jpg"),
        ("a.html", "image/jpeg", "a.jpg"),
        ("a.tar.svg", "image/png", "a.tar.png"),
        ("a.mp4", "image/jpeg", "a.jpg"),
        ("a" * 198 + ".b", "image/webp", "a" * 195 + ".webp"),
    ],
)
def test_extension_is_corrected_to_the_content_type(
    any_store, client, name: str, content_type: str, stored: str
) -> None:
    response = _presign(client, auth(any_store, make_user(any_store, "Alice")), name, content_type)
    assert response.status_code == 200, response.text
    # Yol: klasör/kapsam/<36 karakter UUID>-<ad>
    assert response.json()["storage_path"].rsplit("/", 1)[-1][37:] == stored


def test_type_outside_the_allow_list_is_refused(any_store, client) -> None:
    headers = auth(any_store, make_user(any_store, "Alice"))
    assert _presign(client, headers, "a.jpg", "text/html").status_code == 400


@pytest.mark.parametrize(
    "head,expected",
    [
        (JPEG, "image/jpeg"),
        (PNG, "image/png"),
        (b"GIF89a" + b"g" * 10, "image/gif"),
        (WEBP, "image/webp"),
        (HEIC, "image/heic"),
        (MP4, "video/mp4"),
        (MOV, "video/quicktime"),
        (b"\x00\x00\x00\x08moov" + b"x" * 8, "video/quicktime"),
        (b"\x00\x00\x00\x18ftypavif", None),
        (b"RIFF\x00\x00\x00\x00WAVE", None),
        (b"<html><script>", None),
        (b"\xff", None),
    ],
)
def test_sniff_content_type(head: bytes, expected: str | None) -> None:
    assert sniff_content_type(head[:16]) == expected


@pytest.mark.parametrize(
    "name,declared,body,status",
    [
        ("a.jpg", "image/jpeg", JPEG, 200),
        # Android seçici WebP'yi JPEG'e çevirip eski türü bildirebiliyor (Karar 1).
        ("a.webp", "image/webp", JPEG, 200),
        ("a.mov", "video/quicktime", MP4, 200),
        ("a.jpg", "image/jpeg", MP4, 400),
        ("a.mp4", "video/mp4", JPEG, 400),
        ("a.jpg", "image/jpeg", b"<html><script>alert(1)</script></html>", 400),
        ("a.jpg", "image/jpeg", b"", 400),
    ],
)
def test_upload_content_must_be_in_the_declared_class(
    db_store, db_client, name: str, declared: str, body: bytes, status: int
) -> None:
    ticket = _presign(db_client, auth(db_store, make_user(db_store, "Alice")), name, declared, size=100).json()
    assert _put(db_client, ticket, body, declared).status_code == status
    assert len(_files(db_store)) == (1 if status == 200 else 0)


def test_folder_rule_applies_to_the_real_type(db_store, db_client) -> None:
    """Profil fotoğrafı klasörü HEIC kabul etmez; JPEG diye bildirilse de."""
    headers = auth(db_store, make_user(db_store, "Alice"))
    ticket = _presign(db_client, headers, folder="avatars", size=100).json()
    assert _put(db_client, ticket, HEIC).status_code == 400
    assert _put(db_client, ticket, WEBP).status_code == 200


def test_ticket_binds_size_type_and_path(db_store, db_client) -> None:
    headers = auth(db_store, make_user(db_store, "Alice"))
    ticket = _presign(db_client, headers).json()
    expiry, size, content_type, signature = ticket["token"].split(".")
    assert (size, content_type) == (str(len(JPEG)), "image/jpeg")
    for forged in (
        f"{expiry}.{MB}.{content_type}.{signature}",
        f"{expiry}.{size}.video/mp4.{signature}",
        f"{expiry}.{signature}",
        f"{expiry}.{size}.{content_type}.é",
        ".".join(ticket["token"].split(".")[1:]),
    ):
        response = db_client.put(f"/storage/{ticket['storage_path']}", params={"token": forged}, content=JPEG)
        assert response.status_code == 403
    assert _put(db_client, ticket, JPEG, "text/html").status_code == 400
    assert _put(db_client, ticket, JPEG, None).status_code == 200


def test_oversized_body_is_cut_without_leaving_a_part_file(db_store, db_client) -> None:
    ticket = _presign(db_client, auth(db_store, make_user(db_store, "Alice")), size=2 * MB).json()
    sent = 0

    def chunks():
        nonlocal sent
        yield JPEG
        for _ in range(20):
            sent += 1
            yield b"x" * (512 * KB)

    # Uzunluk bildirilmeyen (chunked) gövde de aynı sınırda kesilir.
    assert _put(db_client, ticket, chunks()).status_code == 413
    assert _files(db_store) == []
    assert _put(db_client, ticket, JPEG + b"x" * (2 * MB)).status_code == 413
    assert _files(db_store) == []


def test_write_stops_reading_at_the_limit(db_store) -> None:
    consumed = 0

    async def endless():
        nonlocal consumed
        while True:
            consumed += 1
            yield JPEG

    write = db_store.storage.write_stream(
        "memories/x/foto.jpg", endless(), max_bytes=10 * len(JPEG), content_type="image/jpeg", **_NO_QUOTA
    )
    with pytest.raises(StorageTooLargeError):
        asyncio.run(write)
    assert consumed == 11


def test_interrupted_upload_leaves_no_part_file(db_store) -> None:
    seen: list[str] = []

    async def broken():
        yield JPEG + b"x" * (2 * MB)
        seen.extend(_files(db_store))
        raise ConnectionError("istemci koptu")

    write = db_store.storage.write_stream(
        "memories/x/foto.jpg", broken(), max_bytes=5 * MB, content_type="image/jpeg", **_NO_QUOTA
    )
    with pytest.raises(ConnectionError):
        asyncio.run(write)
    assert len(seen) == 1 and seen[0].endswith(".part"), "gövde parça parça diske inmeli"
    assert _files(db_store) == []


def test_download_type_comes_only_from_the_allow_list(db_store, db_client) -> None:
    legacy = "memories/eski/sayfa.html"
    path = db_store.storage.resolve(*db_store.storage.split(legacy))
    path.parent.mkdir(parents=True)
    path.write_bytes(b"<script>alert(1)</script>")
    db_store.storage.write("memories/eski/foto.jpg", JPEG, content_type="image/jpeg")

    for storage_path, content_type, disposition in (
        (legacy, "application/octet-stream", "attachment"),
        ("memories/eski/foto.jpg", "image/jpeg", "inline"),
    ):
        url = urlsplit(db_store.storage.download_url(storage_path))
        response = db_client.get(f"{url.path}?{url.query}")
        assert response.status_code == 200
        assert response.headers["content-type"] == content_type
        assert response.headers["content-disposition"] == disposition
        assert response.headers["content-security-policy"] == "default-src 'none'; sandbox"
        assert response.headers["x-content-type-options"] == "nosniff"


# --- Kota ve disk -----------------------------------------------------------


def test_quota_counts_reservations_until_they_expire(any_store, security_env) -> None:
    _set_env(security_env, any_store, STORAGE_QUOTA_MB_PER_USER="1")
    alice = make_user(any_store, "Alice")
    _reserve(any_store, alice, 700 * KB)
    assert error_code(_reserve, any_store, alice, 700 * KB) == 413
    assert error_code(_reserve, any_store, make_user(any_store, "Bob"), 700 * KB) is None

    travel(any_store, alice, timedelta(minutes=14))
    assert error_code(_reserve, any_store, alice, 700 * KB) == 413
    travel(any_store, alice, timedelta(minutes=1))
    _reserve(any_store, alice, 700 * KB)


def test_completed_upload_is_counted_with_its_real_size(any_store, security_env) -> None:
    _set_env(security_env, any_store, STORAGE_QUOTA_MB_PER_USER="1")
    alice = make_user(any_store, "Alice")
    path = _reserve(any_store, alice, 900 * KB)["storage_path"]
    any_store.complete_upload(path, 600 * KB)
    travel(any_store, alice, timedelta(days=1))
    assert error_code(_reserve, any_store, alice, 500 * KB) == 413
    _reserve(any_store, alice, 400 * KB)
    assert error_code(any_store.complete_upload, "memories/x/baska.jpg", 1) == 403


def test_late_upload_is_rechecked_against_the_quota(any_store, security_env) -> None:
    _set_env(security_env, any_store, STORAGE_QUOTA_MB_PER_USER="1")
    alice = make_user(any_store, "Alice")
    late = _reserve(any_store, alice, 700 * KB)["storage_path"]
    travel(any_store, alice, timedelta(minutes=15))
    any_store.complete_upload(_reserve(any_store, alice, 700 * KB)["storage_path"], 700 * KB)
    assert error_code(any_store.complete_upload, late, 700 * KB) == 413
    # Dosyası silinen yüklemenin kaydı kotada kalmaz.
    assert error_code(any_store.get_upload_owner, late) == 403


def test_zero_quota_means_unlimited(any_store, security_env) -> None:
    _set_env(security_env, any_store, STORAGE_QUOTA_MB_PER_USER="0")
    alice = make_user(any_store, "Alice")
    for _ in range(3):
        _reserve(any_store, alice, 2000 * MB)


def test_two_simultaneous_reservations_cannot_exceed_the_quota(any_store, security_env) -> None:
    _set_env(security_env, any_store, STORAGE_QUOTA_MB_PER_USER="1")
    alice = make_user(any_store, "Alice")

    def reserve() -> None:
        _reserve(any_store, alice, 700 * KB)

    assert set(race(any_store, [alice], reserve, reserve)) == {None, 413}


def test_deleting_a_memory_frees_its_quota(any_store, security_env) -> None:
    _set_env(security_env, any_store, STORAGE_QUOTA_MB_PER_USER="1")
    alice, bob = make_user(any_store, "Alice"), make_user(any_store, "Bob")
    pair(any_store, alice, bob)
    path = _reserve(any_store, alice, 700 * KB)["storage_path"]
    if hasattr(any_store, "storage"):
        any_store.storage.write(path, JPEG, content_type="image/jpeg")
    any_store.complete_upload(path, 700 * KB)
    memory = any_store.create_memory(alice, {"media": [{"storage_path": path, "media_type": "photo"}]})

    # Ayrılıkta klasör adı değişir; kota kaydı dosyanın UUID'siyle eşleşmeye devam eder.
    any_store.update_couple(bob, {"status": "archived"})
    assert error_code(_reserve, any_store, alice, 700 * KB) == 413
    assert any_store.delete_memory(alice, memory["id"]) is True
    _reserve(any_store, alice, 700 * KB)


def test_made_up_path_cannot_free_the_quota_of_an_existing_file(db_store, security_env) -> None:
    _set_env(security_env, db_store, STORAGE_QUOTA_MB_PER_USER="1")
    alice = make_user(db_store, "Alice")
    path = _reserve(db_store, alice, 700 * KB)["storage_path"]
    db_store.storage.write(path, JPEG, content_type="image/jpeg")
    db_store.complete_upload(path, 700 * KB)
    memory = db_store.create_memory(
        alice, {"media": [{"storage_path": path.replace("foto.jpg", "yok.jpg"), "media_type": "photo"}]}
    )
    db_store.delete_memory(alice, memory["id"])
    assert db_store.storage.exists(path)
    assert error_code(_reserve, db_store, alice, 700 * KB) == 413


def test_replayed_ticket_cannot_restore_a_deleted_file(db_store, db_client) -> None:
    alice = make_user(db_store, "Alice")
    ticket = _presign(db_client, auth(db_store, alice)).json()
    assert _put(db_client, ticket, JPEG).status_code == 200
    memory = db_store.create_memory(
        alice, {"media": [{"storage_path": ticket["storage_path"], "media_type": "photo"}]}
    )
    db_store.delete_memory(alice, memory["id"])
    assert _put(db_client, ticket, JPEG).status_code == 403
    assert _files(db_store) == []


def test_orphan_cleanup_frees_quota_and_removes_crash_leftovers(db_store, security_env) -> None:
    _set_env(security_env, db_store, STORAGE_QUOTA_MB_PER_USER="1")
    alice = make_user(db_store, "Alice")
    path = _reserve(db_store, alice, 700 * KB)["storage_path"]
    db_store.storage.write(path, JPEG, content_type="image/jpeg")
    db_store.complete_upload(path, 700 * KB)
    on_disk = db_store.storage.file_path(path)
    leftover = on_disk.with_name(on_disk.name + ".deadbeef.part")
    leftover.write_bytes(b"yarim")
    stale = time.time() - 48 * 3600
    for file in (on_disk, leftover):
        os.utime(file, (stale, stale))
    assert db_store.cleanup_orphan_storage(older_than_hours=24) == 2
    assert _files(db_store) == []
    _reserve(db_store, alice, 700 * KB)


def test_quota_message_and_disk_guard_reach_the_client(db_store, db_client, security_env) -> None:
    _set_env(security_env, db_store, STORAGE_QUOTA_MB_PER_USER="1")
    headers = auth(db_store, make_user(db_store, "Alice"))
    over = _presign(db_client, headers, size=2 * MB)
    assert (over.status_code, over.json()["detail"]) == (
        413,
        "Depolama alanın doldu. Yer açmak için eski anılarından bazılarını silebilirsin.",
    )

    ticket = _presign(db_client, headers).json()
    usage = namedtuple("usage", "total used free")
    security_env.setattr(shutil, "disk_usage", lambda _path: usage(10 * MB, 9 * MB, MB))
    db_store.storage.min_free_bytes = MB
    message = "Şu an yükleme yapılamıyor. Lütfen daha sonra tekrar dene."
    for response in (_presign(db_client, headers), _put(db_client, ticket, JPEG)):
        assert (response.status_code, response.json()["detail"]) == (507, message)
    assert _files(db_store) == []
    db_store.storage.min_free_bytes = MB - len(JPEG)
    assert _put(db_client, ticket, JPEG).status_code == 200


# --- Eşzamanlı yükleme ------------------------------------------------------


class _HeldUploads:
    """Gövdesi ilk parçadan sonra bekleyen, gerçekten aynı anda süren yüklemeler."""

    def __init__(self, app, storage) -> None:
        self.storage = storage
        self.release = asyncio.Event()
        self.http = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://testserver"
        )
        self.tasks: list[asyncio.Task] = []

    async def put(self, ticket: dict, body) -> int:
        response = await self.http.put(ticket["upload_url"], content=body, headers={"Content-Type": "image/jpeg"})
        return response.status_code

    async def _held_body(self, failure: Exception | None):
        yield JPEG
        await self.release.wait()
        if failure:
            raise failure
        yield b"son"

    async def hold(self, ticket: dict, failure: Exception | None = None) -> None:
        active = len(self.storage._active_uploads)
        self.tasks.append(asyncio.create_task(self.put(ticket, self._held_body(failure))))
        async with asyncio.timeout(10):
            while len(self.storage._active_uploads) == active:
                await asyncio.sleep(0.01)

    async def finish(self) -> list:
        self.release.set()
        return await asyncio.gather(*self.tasks, return_exceptions=True)


def _stored(store, ticket: dict) -> tuple[bytes, int]:
    """Diskteki içerik ve kotaya yazılan boyut."""
    path = ticket["storage_path"]
    [row] = store._get_many("storage_uploads", filters={"object_id": storage_object_id(path)})
    return store.storage.read(path), row["bytes"]


def test_retry_takes_over_the_stuck_upload_of_the_same_file(db_store, db_client) -> None:
    """Bağlantı kopunca istemci aynı biletle yeniden dener; kopan istek hâlâ açık olabilir."""
    ticket = _presign(db_client, auth(db_store, make_user(db_store, "Alice")), size=100).json()
    retry = JPEG + b"yeni"

    async def scenario() -> None:
        uploads = _HeldUploads(db_client.app, db_store.storage)
        await uploads.hold(ticket)
        assert await uploads.put(ticket, retry) == 200
        # Eski istek sonradan uyanırsa yeni dosyanın ve kotanın üstüne yazamaz.
        assert await uploads.finish() == [409]

    asyncio.run(scenario())
    assert _stored(db_store, ticket) == (retry, len(retry))
    assert len(_files(db_store)) == 1
    assert db_store.storage._active_uploads == {}


def test_superseded_upload_stops_at_its_next_write(db_store) -> None:
    async def scenario() -> int:
        consumed = 0
        superseded = asyncio.Event()

        async def old():
            nonlocal consumed
            for _ in range(5):
                consumed += 1
                yield JPEG + b"x" * MB
                if consumed == 1:
                    await superseded.wait()

        async def new():
            yield JPEG

        def write(body):
            return db_store.storage.write_stream(
                "memories/x/foto.jpg", body, max_bytes=10 * MB, content_type="image/jpeg", **_NO_QUOTA
            )

        stuck = asyncio.create_task(write(old()))
        async with asyncio.timeout(10):
            while not _files(db_store):
                await asyncio.sleep(0.01)
        assert await write(new()) == len(JPEG)
        superseded.set()
        with pytest.raises(UploadSupersededError):
            await stuck
        return consumed

    assert asyncio.run(scenario()) == 2
    assert _files(db_store) == ["foto.jpg"]


def test_superseded_upload_cannot_live_on_small_chunks(db_store) -> None:
    async def scenario() -> int:
        superseded = asyncio.Event()
        small_chunks = 0

        async def old():
            nonlocal small_chunks
            yield JPEG + b"x" * MB
            await superseded.wait()
            for _ in range(100):
                small_chunks += 1
                yield b"x"

        async def new():
            yield JPEG

        def write(body):
            return db_store.storage.write_stream(
                "memories/x/foto.jpg", body, max_bytes=10 * MB, content_type="image/jpeg", **_NO_QUOTA
            )

        stuck = asyncio.create_task(write(old()))
        async with asyncio.timeout(10):
            while not _files(db_store):
                await asyncio.sleep(0.01)
        assert await write(new()) == len(JPEG)
        superseded.set()
        with pytest.raises(UploadSupersededError):
            await stuck
        return small_chunks

    assert asyncio.run(scenario()) == 1
    assert _files(db_store) == ["foto.jpg"]
    assert db_store.storage.read("memories/x/foto.jpg") == JPEG


def test_takeover_during_quota_write_keeps_size_and_file_together(db_store, db_client, monkeypatch) -> None:
    """Eski istek dosyayı koydu, kotayı yazarken yenisi geldi: son yazan ikisinde de aynı olmalı."""
    ticket = _presign(db_client, auth(db_store, make_user(db_store, "Alice")), size=100).json()
    old, new = JPEG, JPEG + b"daha-uzun"
    writing, release = threading.Event(), threading.Event()
    complete_upload = db_store.complete_upload

    def slow_complete(storage_path: str, size: int) -> None:
        if size == len(old):
            writing.set()
            assert release.wait(timeout=10)
        complete_upload(storage_path, size)

    monkeypatch.setattr(db_store, "complete_upload", slow_complete)

    async def scenario() -> list[int]:
        uploads = _HeldUploads(db_client.app, db_store.storage)
        first = asyncio.create_task(uploads.put(ticket, old))
        assert await asyncio.to_thread(writing.wait, 10)
        second = asyncio.create_task(uploads.put(ticket, new))
        await asyncio.wait([second], timeout=0.5)
        release.set()
        return await asyncio.gather(first, second)

    assert asyncio.run(scenario()) == [200, 200]
    assert _stored(db_store, ticket) == (new, len(new))


def test_user_has_at_most_four_active_uploads(db_store, db_client) -> None:
    alice, bob = (auth(db_store, make_user(db_store, name)) for name in ("Alice", "Bob"))
    tickets = [_presign(db_client, alice, size=100).json() for _ in range(5)]
    other = _presign(db_client, bob, size=100).json()

    async def scenario() -> None:
        uploads = _HeldUploads(db_client.app, db_store.storage)
        for ticket in tickets[:4]:
            await uploads.hold(ticket)
        assert await uploads.put(tickets[4], JPEG) == 429
        assert await uploads.put(other, JPEG) == 200
        assert await uploads.finish() == [200] * 4
        assert await uploads.put(tickets[4], JPEG) == 200

    asyncio.run(scenario())


def test_superseded_uploads_do_not_count_towards_the_limit(db_store, db_client) -> None:
    alice = auth(db_store, make_user(db_store, "Alice"))
    retried, *others = [_presign(db_client, alice, size=100).json() for _ in range(5)]

    async def scenario() -> None:
        uploads = _HeldUploads(db_client.app, db_store.storage)
        await uploads.hold(retried)
        assert await uploads.put(retried, JPEG) == 200
        # Kopan ilk istek hâlâ asılı; yine de dört yeni yüklemeye yer var.
        for ticket in others:
            await uploads.hold(ticket)
        assert await uploads.finish() == [409, 200, 200, 200, 200]

    asyncio.run(scenario())


@pytest.mark.parametrize("failure", [ConnectionError("istemci koptu"), None], ids=["kopan", "susan"])
def test_dead_uploads_do_not_hold_the_user_limit(db_store, db_client, monkeypatch, failure) -> None:
    alice = auth(db_store, make_user(db_store, "Alice"))
    tickets = [_presign(db_client, alice, size=100).json() for _ in range(5)]
    if failure is None:
        monkeypatch.setattr(storage_service, "_READ_TIMEOUT_SECONDS", 1)

    async def scenario() -> None:
        uploads = _HeldUploads(db_client.app, db_store.storage)
        for ticket in tickets[:4]:
            await uploads.hold(ticket, failure)
        assert await uploads.put(tickets[4], JPEG) == 429
        if failure:
            await uploads.finish()
        else:
            # Hiç veri göndermeyen istekler kendiliğinden düşer.
            async with asyncio.timeout(10):
                assert await asyncio.gather(*uploads.tasks) == [400] * 4
        assert await uploads.put(tickets[4], JPEG) == 200

    asyncio.run(scenario())
    assert db_store.storage._active_uploads == {}
    assert len(_files(db_store)) == 1


def test_disk_filling_up_during_an_upload_stops_it(db_store, db_client, security_env) -> None:
    """Baştaki denetim geçse de her parçadan önce boş alana yeniden bakılır."""
    ticket = _presign(db_client, auth(db_store, make_user(db_store, "Alice")), size=5 * MB).json()
    usage = namedtuple("usage", "total used free")

    def disk_usage(_path):
        return usage(100 * MB, 0, 2 * MB if _files(db_store) else 50 * MB)

    security_env.setattr(shutil, "disk_usage", disk_usage)
    db_store.storage.min_free_bytes = 2 * MB

    async def body():
        for part in (JPEG + b"x" * MB, b"x" * MB, b"x" * MB):
            yield part

    async def scenario() -> int:
        return await _HeldUploads(db_client.app, db_store.storage).put(ticket, body())

    assert asyncio.run(scenario()) == 507
    assert _files(db_store) == []


# --- Profil fotoğrafı -------------------------------------------------------


def _avatar(store, user_id: str, name: str = "avatar.jpg") -> tuple[str, str]:
    ticket = store.create_upload_presign(user_id, name, "avatars", content_type="image/jpeg", content_length=700 * KB)
    path = ticket["storage_path"]
    if hasattr(store, "storage"):
        store.storage.write(path, JPEG, content_type="image/jpeg")
    store.complete_upload(path, 700 * KB)
    return path, f"http://testserver/storage/{path}"


def _exists(store, path: str) -> bool:
    reserved = error_code(store.get_upload_owner, path) is None
    if hasattr(store, "storage"):
        assert store.storage.exists(path) is reserved
    return reserved


def test_changing_the_avatar_removes_only_the_previous_own_file(any_store) -> None:
    alice, bob = make_user(any_store, "Alice"), make_user(any_store, "Bob")
    pair(any_store, alice, bob)
    (first, first_url), (second, second_url) = _avatar(any_store, alice), _avatar(any_store, alice)
    (partners, partners_url) = _avatar(any_store, bob)

    any_store.update_profile(alice, {"avatar_url": first_url})
    any_store.update_profile(alice, {"full_name": "Ayşe"})
    any_store.update_profile(alice, {"avatar_url": f"{first_url}?v=2"})
    assert _exists(any_store, first)

    any_store.update_profile(alice, {"avatar_url": second_url})
    assert (_exists(any_store, first), _exists(any_store, second)) == (False, True)

    # Çift klasörü ortak: partnerin fotoğrafını gösterip bırakmak onu silmez.
    any_store.update_profile(alice, {"avatar_url": partners_url})
    assert (_exists(any_store, second), _exists(any_store, partners)) == (False, True)
    any_store.update_profile(alice, {"avatar_url": None})
    assert _exists(any_store, partners)


def test_avatar_change_leaves_memories_and_old_files_alone(db_store) -> None:
    alice = make_user(db_store, "Alice")
    memory_path = _reserve(db_store, alice, len(JPEG))["storage_path"]
    db_store.storage.write(memory_path, JPEG, content_type="image/jpeg")
    # 0005 öncesinden kalan, kota kaydı olmayan profil fotoğrafı.
    legacy = f"avatars/{alice}/{uuid4()}-avatar.jpg"
    db_store.storage.write(legacy, JPEG, content_type="image/jpeg")
    for path in (memory_path, legacy):
        db_store.update_profile(alice, {"avatar_url": f"http://testserver/storage/{path}"})
        db_store.update_profile(alice, {"avatar_url": None})
        assert db_store.storage.exists(path)


def test_account_deletion_removes_own_avatars_only(db_store) -> None:
    alice, bob = make_user(db_store, "Alice"), make_user(db_store, "Bob")
    couple_id = pair(db_store, alice, bob)
    own, own_url = _avatar(db_store, alice)
    partners, partners_url = _avatar(db_store, bob)
    legacy = f"avatars/{couple_id}/{uuid4()}-avatar.jpg"
    db_store.storage.write(legacy, JPEG, content_type="image/jpeg")
    db_store.update_profile(alice, {"avatar_url": own_url})
    db_store.update_profile(bob, {"avatar_url": partners_url})
    # `avatar_url` istemciden gelir; partnerin dosyasını göstermek onu sildirmez.
    db_store.db.execute(sql.SQL("update profiles set avatar_url = %s where id = %s"), [partners_url, alice])

    db_store.delete_account(alice)
    assert [db_store.storage.exists(path) for path in (own, partners, legacy)] == [False, True, True]


# --- Dışa aktarma -----------------------------------------------------------


@pytest.fixture
def exported_user(db_store) -> tuple[str, str]:
    alice = make_user(db_store, "Alice")
    path = _reserve(db_store, alice, len(JPEG))["storage_path"]
    db_store.storage.write(path, JPEG, content_type="image/jpeg")
    memory = db_store.create_memory(alice, {"media": [{"storage_path": path, "media_type": "photo"}]})
    return alice, f"media/{memory['id']}/{path.rsplit('/', 1)[-1]}"


def test_export_streams_media_from_disk(db_store, db_client, exported_user, monkeypatch) -> None:
    def no_whole_file_read(*_args):
        raise AssertionError("dosya bütünüyle belleğe okunmamalı")

    monkeypatch.setattr(db_store.storage, "read", no_whole_file_read)
    alice, entry = exported_user
    response = db_client.get("/memories/export", headers=auth(db_store, alice))
    assert response.status_code == 200
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        assert set(archive.namelist()) == {"memories.json", entry}
        assert archive.read(entry) == JPEG


def test_export_over_the_limit_is_refused_before_reading(db_store, db_client, exported_user, monkeypatch) -> None:
    monkeypatch.setattr(memories_routes, "EXPORT_TOTAL_BYTES_LIMIT", len(JPEG) - 1)
    monkeypatch.setattr(
        zipfile.ZipFile, "write", lambda *_a, **_k: pytest.fail("sınır dosyalar okunmadan denetlenmeli")
    )
    assert db_client.get("/memories/export", headers=auth(db_store, exported_user[0])).status_code == 413


def test_export_is_rate_limited(any_store, client) -> None:
    headers = auth(any_store, make_user(any_store, "Alice"))
    codes = [client.get("/memories/export", headers=headers).status_code for _ in range(6)]
    assert codes == [200] * 5 + [429]
