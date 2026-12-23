from __future__ import annotations

import time
from types import SimpleNamespace
from urllib.parse import urlsplit
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.rate_limit import limiter
from app.api.routes import storage as storage_routes
from app.services.storage import ObjectStorage


@pytest.fixture
def downloads(tmp_path, monkeypatch):
    storage = ObjectStorage(SimpleNamespace(
        storage_root=str(tmp_path), storage_signing_secret="storage-test-" + "x" * 32,
        public_api_base_url="http://testserver", storage_min_free_mb=0,
    ))
    path = f"memories/{uuid4()}/clip.mp4"
    storage.write(path, b"0123456789abcdef", content_type="video/mp4")
    monkeypatch.setattr(storage_routes, "get_store", lambda: SimpleNamespace(storage=storage))
    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(storage_routes.router)
    url = urlsplit(storage.download_url(path))
    return TestClient(app), storage, path, url.path + "?" + url.query


@pytest.mark.parametrize("range_header,body,content_range", [
    ("bytes=2-5", b"2345", "bytes 2-5/16"),
    ("bytes=8-", b"89abcdef", "bytes 8-15/16"),
    ("bytes=-4", b"cdef", "bytes 12-15/16"),
])
def test_signed_video_supports_byte_seek(downloads, range_header, body, content_range):
    api, _, _, url = downloads
    response = api.get(url, headers={"Range": range_header})
    assert response.status_code == 206
    assert response.content == body
    assert response.headers["content-range"] == content_range
    assert int(response.headers["content-length"]) == len(body)
    assert response.headers["accept-ranges"] == "bytes"
    assert response.headers["cache-control"] == "private, max-age=60"
    assert response.headers["x-content-type-options"] == "nosniff"


def test_signed_download_streams_file_without_loading_object_into_bytes(downloads, monkeypatch):
    api, storage, _, url = downloads

    def no_whole_file_read(*args):
        raise AssertionError("Download must not buffer the whole object with ObjectStorage.read")

    monkeypatch.setattr(storage, "read", no_whole_file_read)
    response = api.get(url)
    assert response.status_code == 200
    assert response.content == b"0123456789abcdef"


@pytest.mark.parametrize("range_header,expected", [("bytes=50-60", 416), ("bytes=invalid", 400)])
def test_signed_download_rejects_invalid_ranges(downloads, range_header, expected):
    api, _, _, url = downloads
    response = api.get(url, headers={"Range": range_header})
    assert response.status_code == expected
    if expected == 416:
        assert response.headers["content-range"] == "bytes */16"


def test_range_does_not_bypass_expiry_operation_or_path_ticket(downloads):
    api, storage, path, _ = downloads
    invalid_tokens = [
        "invalid", storage._sign("get", path, int(time.time()) - 1),
        storage._sign("put", path, int(time.time()) + 60),
        storage._sign("get", path + "other", int(time.time()) + 60),
    ]
    for token in invalid_tokens:
        response = api.get(f"/storage/{path}", params={"token": token}, headers={"Range": "bytes=2-5"})
        assert response.status_code == 403


def test_public_avatar_and_signed_missing_object_keep_previous_behavior(downloads):
    api, storage, _, _ = downloads
    avatar = f"avatars/{uuid4()}/avatar.png"
    storage.write(avatar, b"avatar-bytes", content_type="image/png")
    public = api.get(f"/storage/{avatar}")
    assert public.status_code == 200
    assert public.headers["cache-control"] == "public, max-age=86400"
    assert public.content == b"avatar-bytes"
    missing = urlsplit(storage.download_url(f"memories/{uuid4()}/missing.mp4"))
    assert api.get(missing.path + "?" + missing.query).status_code == 404


def test_valid_ticket_cannot_escape_its_bucket_directory(downloads):
    api, storage, _, _ = downloads
    target = f"{uuid4()}/secret.mp4"
    storage.write("capsules/" + target, b"private-capsule", content_type="video/mp4")
    unsafe_path = "memories/../capsules/" + target
    token = storage._sign("get", unsafe_path, int(time.time()) + 60)
    response = api.get("/storage/memories/%2e%2e/capsules/" + target, params={"token": token})
    assert response.status_code == 404
    assert b"private-capsule" not in response.content
