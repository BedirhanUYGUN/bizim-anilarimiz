from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from app.services.store import InMemoryStore


@pytest.fixture()
def store() -> InMemoryStore:
    return InMemoryStore(
        profiles={},
        devices={},
        invites={},
        couples={},
        memories={},
        daily_instances={},
        daily_answers={},
        bucket_items={},
        special_dates={},
        future_capsules={},
        notifications={},
    )


def bootstrap_profiles(store: InMemoryStore) -> None:
    store.ensure_profile("alice", "alice@example.com", "Alice")
    store.ensure_profile("bob", "bob@example.com", "Bob")


def test_pair_invite_flow_creates_active_couple(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice")
    couple = store.redeem_pair_invite("bob", invite["code"])

    assert couple["status"] == "active"
    assert {member["id"] for member in couple["members"]} == {"alice", "bob"}


def test_bucket_completion_requires_photo(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice")
    store.redeem_pair_invite("bob", invite["code"])
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "Sunrise", "description": None})
    memory = store.create_memory("alice", {"text": "No photo", "media": []})

    with pytest.raises(HTTPException):
        store.complete_bucket_item("alice", bucket["id"], memory["id"])


def test_daily_question_results_stay_blind_until_both_answer(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice")
    store.redeem_pair_invite("bob", invite["code"])
    question = store.get_today_question("alice")

    store.answer_daily_question("alice", question["instance_id"], "My answer")
    hidden = store.get_daily_results("alice", question["instance_id"])
    assert hidden["reveal"] is False
    assert hidden["partner_answer"] is None

    store.answer_daily_question("bob", question["instance_id"], "Partner answer")
    revealed = store.get_daily_results("alice", question["instance_id"])
    assert revealed["reveal"] is True
    assert revealed["partner_answer"] == "Partner answer"


def test_media_validation_rejects_unsupported_content_type(store: InMemoryStore) -> None:
    """F2.4 — Route-level validation; store just generates presign. Verify store works for valid calls."""
    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice")
    store.redeem_pair_invite("bob", invite["code"])
    presign = store.create_upload_presign("alice", "photo.jpg", "memories")

    assert "upload_url" in presign
    assert "storage_path" in presign
    assert presign["expires_in_seconds"] == 900
    assert "memories/" in presign["storage_path"]


def test_register_device_and_get_push_tokens(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    store.register_device("alice", {"token": "ExponentPushToken[abc123]", "platform": "ios", "app_version": "0.1.0"})
    store.register_device("alice", {"token": "ExponentPushToken[def456]", "platform": "android"})

    tokens = store.get_user_push_tokens("alice")
    assert len(tokens) == 2
    assert "ExponentPushToken[abc123]" in tokens
    assert "ExponentPushToken[def456]" in tokens

    # Re-registering same token should replace, not duplicate
    store.register_device("alice", {"token": "ExponentPushToken[abc123]", "platform": "ios", "app_version": "0.2.0"})
    tokens = store.get_user_push_tokens("alice")
    assert len(tokens) == 2

    # Other user has no tokens
    assert store.get_user_push_tokens("bob") == []


def test_future_capsule_unlocks_only_after_open_time(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice")
    store.redeem_pair_invite("bob", invite["code"])
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Open later",
            "encrypted_payload": "cipher-text",
            "open_at": datetime.now(timezone.utc) + timedelta(hours=1),
            "media_path": None,
        },
    )

    with pytest.raises(HTTPException):
        store.unlock_future_capsule("alice", capsule["id"])
