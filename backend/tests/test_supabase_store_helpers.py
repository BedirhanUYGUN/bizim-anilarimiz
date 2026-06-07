from __future__ import annotations

import pytest
from fastapi import HTTPException

from app.schemas.memory import UploadPresignRequest
from app.services.supabase_store import _safe_file_name


# ---- _safe_file_name (store-level defansif katman) ----------------------------


def test_safe_file_name_accepts_normal_filename() -> None:
    assert _safe_file_name("photo-001.jpg") == "photo-001.jpg"
    assert _safe_file_name("a.png") == "a.png"
    assert _safe_file_name("video_2026.mp4") == "video_2026.mp4"


def test_safe_file_name_rejects_dotdot() -> None:
    """`..` literal'i dosya adı olarak reddedilmeli."""
    with pytest.raises(HTTPException) as exc:
        _safe_file_name("..")
    assert exc.value.status_code == 400


def test_safe_file_name_rejects_single_dot() -> None:
    """`.` da geçerli bir dosya adı sayılmaz (baş/son nokta yasak)."""
    with pytest.raises(HTTPException) as exc:
        _safe_file_name(".")
    assert exc.value.status_code == 400


def test_safe_file_name_rejects_leading_dot() -> None:
    with pytest.raises(HTTPException):
        _safe_file_name(".hidden")


def test_safe_file_name_rejects_trailing_dot() -> None:
    with pytest.raises(HTTPException):
        _safe_file_name("file.")


def test_safe_file_name_rejects_dotdot_substring() -> None:
    """Ortada `..` literal'i geçen herhangi bir form reddedilmeli."""
    with pytest.raises(HTTPException):
        _safe_file_name("foo..bar.jpg")
    with pytest.raises(HTTPException):
        _safe_file_name("..foo")
    with pytest.raises(HTTPException):
        _safe_file_name("foo..")


def test_safe_file_name_rejects_path_separator() -> None:
    with pytest.raises(HTTPException):
        _safe_file_name("dir/file.png")
    with pytest.raises(HTTPException):
        _safe_file_name("dir\\file.png")


def test_safe_file_name_rejects_empty() -> None:
    with pytest.raises(HTTPException):
        _safe_file_name("")


def test_safe_file_name_rejects_too_long() -> None:
    with pytest.raises(HTTPException):
        _safe_file_name("a" * 201 + ".jpg")


# ---- UploadPresignRequest (Pydantic schema seviyesi) --------------------------


def test_upload_presign_rejects_dotdot_file_name() -> None:
    with pytest.raises(ValueError):
        UploadPresignRequest(file_name="..", content_type="image/jpeg", content_length=100)


def test_upload_presign_rejects_dotdot_substring() -> None:
    with pytest.raises(ValueError):
        UploadPresignRequest(file_name="foo..bar.jpg", content_type="image/jpeg", content_length=100)


def test_upload_presign_rejects_leading_dot() -> None:
    with pytest.raises(ValueError):
        UploadPresignRequest(file_name=".hidden", content_type="image/jpeg", content_length=100)


def test_upload_presign_accepts_valid_name() -> None:
    req = UploadPresignRequest(
        file_name="photo-001.jpg", content_type="image/jpeg", content_length=100
    )
    assert req.file_name == "photo-001.jpg"


def test_upload_presign_requires_content_length() -> None:
    """B-036 — content_length zorunlu; client size validation bypass'ı kapalı."""
    with pytest.raises(ValueError):
        UploadPresignRequest(file_name="photo.jpg", content_type="image/jpeg")
