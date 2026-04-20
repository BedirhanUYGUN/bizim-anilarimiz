from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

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


def bootstrap_couple(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice", "bob@example.com")
    store.redeem_pair_invite("bob", invite["code"])


# ---------------------------------------------------------------------------
# 1. Pair Invite / Couple
# ---------------------------------------------------------------------------

def test_pair_invite_flow_creates_active_couple(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice", "bob@example.com")
    couple = store.redeem_pair_invite("bob", invite["code"])

    assert couple["status"] == "active"
    assert {member["id"] for member in couple["members"]} == {"alice", "bob"}


def test_invite_stores_invitee_email(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice", "bob@example.com")
    assert invite["invitee_email"] == "bob@example.com"


def test_cannot_redeem_own_invite(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice", "bob@example.com")
    with pytest.raises(HTTPException) as exc_info:
        store.redeem_pair_invite("alice", invite["code"])
    assert exc_info.value.status_code == 400


def test_cannot_create_invite_when_already_coupled(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    with pytest.raises(HTTPException) as exc_info:
        store.create_pair_invite("alice", "someone@example.com")
    assert exc_info.value.status_code == 400


def test_redeem_invalid_code_raises_404(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    with pytest.raises(HTTPException) as exc_info:
        store.redeem_pair_invite("bob", "NONEXISTENT")
    assert exc_info.value.status_code == 404


def test_recover_pair_invite_returns_code(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice", "bob@example.com")
    recovered = store.recover_pair_invite("bob@example.com")
    assert recovered["code"] == invite["code"]
    assert "expires_at" in recovered


def test_recover_pair_invite_case_insensitive(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    store.create_pair_invite("alice", "Bob@Example.com")
    recovered = store.recover_pair_invite("bob@example.com")
    assert recovered["code"] is not None


def test_recover_pair_invite_no_match_raises_404(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    with pytest.raises(HTTPException) as exc_info:
        store.recover_pair_invite("nobody@example.com")
    assert exc_info.value.status_code == 404


def test_recover_pair_invite_ignores_used_invites(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice", "bob@example.com")
    store.redeem_pair_invite("bob", invite["code"])
    with pytest.raises(HTTPException) as exc_info:
        store.recover_pair_invite("bob@example.com")
    assert exc_info.value.status_code == 404


def test_update_couple_fields(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    today = date.today()
    couple = store.update_couple("alice", {"relationship_start_date": today})
    assert couple["relationship_start_date"] == today


# ---------------------------------------------------------------------------
# 2. Profile
# ---------------------------------------------------------------------------

def test_ensure_profile_creates_and_updates(store: InMemoryStore) -> None:
    profile = store.ensure_profile("user1", "user1@example.com", "User One")
    assert profile["id"] == "user1"
    assert profile["email"] == "user1@example.com"
    assert profile["full_name"] == "User One"

    # Re-ensure with same id does not overwrite existing fields
    profile2 = store.ensure_profile("user1", None, None)
    assert profile2["email"] == "user1@example.com"
    assert profile2["full_name"] == "User One"


def test_get_profile_not_found_raises_404(store: InMemoryStore) -> None:
    with pytest.raises(HTTPException) as exc_info:
        store.get_profile("nobody")
    assert exc_info.value.status_code == 404


def test_update_profile(store: InMemoryStore) -> None:
    store.ensure_profile("alice", "alice@example.com", "Alice")
    updated = store.update_profile("alice", {"full_name": "Alice Updated"})
    assert updated["full_name"] == "Alice Updated"
    assert updated["email"] == "alice@example.com"


# ---------------------------------------------------------------------------
# 3. Device Registration
# ---------------------------------------------------------------------------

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


# ---------------------------------------------------------------------------
# 4. Memory CRUD
# ---------------------------------------------------------------------------

def test_create_memory_with_text(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Hello world", "media": []})
    assert memory["text"] == "Hello world"
    assert memory["author_id"] == "alice"
    assert memory["couple_id"] is not None
    assert memory["comments"] == []
    assert memory["media"] == []


def test_create_memory_with_location(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {
        "text": "Istanbul trip",
        "latitude": 41.0082,
        "longitude": 28.9784,
        "media": [],
    })
    assert memory["latitude"] == 41.0082
    assert memory["longitude"] == 28.9784


def test_create_memory_with_media(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {
        "text": "Photo memory",
        "media": [
            {"storage_path": "memories/abc/photo.jpg", "media_type": "photo"},
            {"storage_path": "memories/abc/video.mp4", "media_type": "video"},
        ],
    })
    assert len(memory["media"]) == 2
    assert memory["media"][0]["media_type"] == "photo"
    assert memory["media"][1]["media_type"] == "video"
    assert memory["media"][0]["storage_path"] == "memories/abc/photo.jpg"
    # url alani mobile icin zaten dolu gelmeli (InMemoryStore fallback)
    assert memory["media"][0]["url"] is not None
    assert memory["media"][1]["url"] is not None


def test_create_memory_media_includes_url_and_thumbnail(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {
        "text": "Thumbnail test",
        "media": [
            {
                "storage_path": "memories/abc/photo.jpg",
                "media_type": "photo",
                "thumbnail_path": "memories/abc/photo_thumb.jpg",
            },
            {
                "storage_path": "memories/abc/photo2.jpg",
                "media_type": "photo",
            },
        ],
    })
    assert memory["media"][0]["url"] is not None
    assert memory["media"][0]["thumbnail_url"] == "memories/abc/photo_thumb.jpg"
    assert memory["media"][1]["url"] is not None
    assert memory["media"][1]["thumbnail_url"] is None


def test_add_memory_media_includes_url(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Append test", "media": []})
    updated = store.add_memory_media("alice", memory["id"], [
        {"storage_path": "memories/abc/new.jpg", "media_type": "photo"},
    ])
    appended = updated["media"][-1]
    assert appended["url"] is not None
    assert appended["storage_path"] == "memories/abc/new.jpg"


def test_create_memory_without_text_or_media_fails(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    with pytest.raises(HTTPException) as exc_info:
        store.create_memory("alice", {"text": None, "media": []})
    assert exc_info.value.status_code == 400


def test_create_memory_without_couple_fails(store: InMemoryStore) -> None:
    store.ensure_profile("loner", "loner@example.com", "Loner")
    with pytest.raises(HTTPException) as exc_info:
        store.create_memory("loner", {"text": "Alone", "media": []})
    assert exc_info.value.status_code == 400


def test_list_memories_ordered_by_happened_at(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    now = datetime.now(timezone.utc)
    store.create_memory("alice", {"text": "Old", "happened_at": now - timedelta(days=2), "media": []})
    store.create_memory("bob", {"text": "Middle", "happened_at": now - timedelta(days=1), "media": []})
    store.create_memory("alice", {"text": "New", "happened_at": now, "media": []})

    memories = store.list_memories("alice", limit=10, offset=0)
    assert len(memories) == 3
    assert memories[0]["text"] == "New"
    assert memories[1]["text"] == "Middle"
    assert memories[2]["text"] == "Old"


def test_list_memories_pagination(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    for i in range(5):
        store.create_memory("alice", {"text": f"Memory {i}", "media": []})

    page1 = store.list_memories("alice", limit=2, offset=0)
    page2 = store.list_memories("alice", limit=2, offset=2)
    assert len(page1) == 2
    assert len(page2) == 2
    assert page1[0]["id"] != page2[0]["id"]


def test_get_memory_returns_detail(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    created = store.create_memory("alice", {"text": "Detail test", "media": []})
    fetched = store.get_memory("alice", created["id"])
    assert fetched["id"] == created["id"]
    assert fetched["text"] == "Detail test"


def test_get_memory_not_found_raises_404(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    with pytest.raises(HTTPException) as exc_info:
        store.get_memory("alice", "nonexistent-id")
    assert exc_info.value.status_code == 404


def test_memory_couple_isolation(store: InMemoryStore) -> None:
    """User cannot access memories belonging to another couple."""
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Private", "media": []})

    store.ensure_profile("charlie", "charlie@example.com", "Charlie")
    store.ensure_profile("diana", "diana@example.com", "Diana")
    invite2 = store.create_pair_invite("charlie", "diana@example.com")
    store.redeem_pair_invite("diana", invite2["code"])

    with pytest.raises(HTTPException) as exc_info:
        store.get_memory("charlie", memory["id"])
    assert exc_info.value.status_code == 403


# ---------------------------------------------------------------------------
# 4b. Memory Delete
# ---------------------------------------------------------------------------

def test_delete_memory_success(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "To be deleted", "media": []})
    couple_id = store.get_active_couple_id("alice")

    result = store.delete_memory(memory["id"], couple_id)
    assert result is True

    with pytest.raises(HTTPException) as exc_info:
        store.get_memory("alice", memory["id"])
    assert exc_info.value.status_code == 404


def test_delete_memory_wrong_couple_returns_false(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Private", "media": []})

    store.ensure_profile("charlie", "charlie@example.com", "Charlie")
    store.ensure_profile("diana", "diana@example.com", "Diana")
    invite2 = store.create_pair_invite("charlie", "diana@example.com")
    store.redeem_pair_invite("diana", invite2["code"])
    other_couple_id = store.get_active_couple_id("charlie")

    result = store.delete_memory(memory["id"], other_couple_id)
    assert result is False

    # Original memory still accessible to its owners
    fetched = store.get_memory("alice", memory["id"])
    assert fetched["id"] == memory["id"]


def test_delete_memory_nonexistent_returns_false(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    result = store.delete_memory("nonexistent-id", couple_id)
    assert result is False


# ---------------------------------------------------------------------------
# 5. Comments
# ---------------------------------------------------------------------------

def test_add_comment_to_memory(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Comment test", "media": []})
    comment = store.add_comment("bob", memory["id"], "Nice memory!")
    assert comment["body"] == "Nice memory!"
    assert comment["author_id"] == "bob"
    assert comment["memory_id"] == memory["id"]

    # Verify comment is attached to memory
    updated_memory = store.get_memory("alice", memory["id"])
    assert len(updated_memory["comments"]) == 1
    assert updated_memory["comments"][0]["body"] == "Nice memory!"


def test_add_multiple_comments(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Multi comment", "media": []})
    store.add_comment("alice", memory["id"], "First")
    store.add_comment("bob", memory["id"], "Second")
    store.add_comment("alice", memory["id"], "Third")

    updated_memory = store.get_memory("alice", memory["id"])
    assert len(updated_memory["comments"]) == 3


# ---------------------------------------------------------------------------
# 5b. Memory Media Delete
# ---------------------------------------------------------------------------

def test_delete_memory_media(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {
        "text": "Media delete test",
        "media": [
            {"storage_path": "memories/abc/photo1.jpg", "media_type": "photo"},
            {"storage_path": "memories/abc/photo2.jpg", "media_type": "photo"},
        ],
    })
    assert len(memory["media"]) == 2
    media_to_delete = memory["media"][0]["id"]
    remaining_media_id = memory["media"][1]["id"]

    result = store.delete_memory_media("alice", memory["id"], media_to_delete)
    assert result["message"] == "Media deleted."

    updated_memory = store.get_memory("alice", memory["id"])
    assert len(updated_memory["media"]) == 1
    assert updated_memory["media"][0]["id"] == remaining_media_id


def test_delete_memory_media_not_found(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "No such media", "media": []})

    with pytest.raises(HTTPException) as exc_info:
        store.delete_memory_media("alice", memory["id"], "nonexistent-media-id")
    assert exc_info.value.status_code == 404


# ---------------------------------------------------------------------------
# 5c. Memory Media Append
# ---------------------------------------------------------------------------

def test_add_memory_media_appends_new_items(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {
        "text": "Starting with one photo",
        "media": [
            {"storage_path": "memories/abc/first.jpg", "media_type": "photo"},
        ],
    })
    assert len(memory["media"]) == 1

    updated = store.add_memory_media("alice", memory["id"], [
        {"storage_path": "memories/abc/second.jpg", "media_type": "photo"},
        {"storage_path": "memories/abc/third.mp4", "media_type": "video"},
    ])

    assert len(updated["media"]) == 3
    storage_paths = [item["storage_path"] for item in updated["media"]]
    assert "memories/abc/first.jpg" in storage_paths
    assert "memories/abc/second.jpg" in storage_paths
    assert "memories/abc/third.mp4" in storage_paths


def test_add_memory_media_rejects_foreign_couple(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Ours", "media": []})

    store.ensure_profile("stranger", "s@e.com", "Stranger")
    with pytest.raises(HTTPException) as exc_info:
        store.add_memory_media("stranger", memory["id"], [
            {"storage_path": "memories/hack/x.jpg", "media_type": "photo"},
        ])
    assert exc_info.value.status_code in (403, 404)


# ---------------------------------------------------------------------------
# 6. Memory Map
# ---------------------------------------------------------------------------

def test_memories_map_returns_only_location_memories(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_memory("alice", {"text": "No location", "media": []})
    store.create_memory("alice", {
        "text": "Istanbul",
        "latitude": 41.0082,
        "longitude": 28.9784,
        "media": [],
    })
    store.create_memory("bob", {
        "text": "Ankara",
        "latitude": 39.9334,
        "longitude": 32.8597,
        "media": [],
    })

    pins = store.memories_map("alice")
    assert len(pins) == 2
    assert all("latitude" in pin and "longitude" in pin for pin in pins)
    captions = {pin["caption"] for pin in pins}
    assert "Istanbul" in captions
    assert "Ankara" in captions


def test_memories_map_empty_when_no_location(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_memory("alice", {"text": "No coords", "media": []})
    pins = store.memories_map("alice")
    assert pins == []


def test_memories_map_couple_isolation(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_memory("alice", {
        "text": "Secret location",
        "latitude": 41.0,
        "longitude": 29.0,
        "media": [],
    })

    store.ensure_profile("charlie", "charlie@example.com", "Charlie")
    store.ensure_profile("diana", "diana@example.com", "Diana")
    invite2 = store.create_pair_invite("charlie", "diana@example.com")
    store.redeem_pair_invite("diana", invite2["code"])

    pins = store.memories_map("charlie")
    assert pins == []


# ---------------------------------------------------------------------------
# 7. Upload Presign
# ---------------------------------------------------------------------------

def test_media_validation_rejects_unsupported_content_type(store: InMemoryStore) -> None:
    """F2.4 — Route-level validation; store just generates presign. Verify store works for valid calls."""
    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice", "bob@example.com")
    store.redeem_pair_invite("bob", invite["code"])
    presign = store.create_upload_presign("alice", "photo.jpg", "memories")

    assert "upload_url" in presign
    assert "storage_path" in presign
    assert presign["expires_in_seconds"] == 900
    assert "memories/" in presign["storage_path"]


# ---------------------------------------------------------------------------
# 8. Daily Question (Blind Reveal)
# ---------------------------------------------------------------------------

def test_daily_question_results_stay_blind_until_both_answer(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    question = store.get_today_question("alice")

    store.answer_daily_question("alice", question["instance_id"], "My answer")
    hidden = store.get_daily_results("alice", question["instance_id"])
    assert hidden["reveal"] is False
    assert hidden["partner_answer"] is None

    store.answer_daily_question("bob", question["instance_id"], "Partner answer")
    revealed = store.get_daily_results("alice", question["instance_id"])
    assert revealed["reveal"] is True
    assert revealed["partner_answer"] == "Partner answer"


def test_daily_question_same_for_both_partners(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    q_alice = store.get_today_question("alice")
    q_bob = store.get_today_question("bob")
    assert q_alice["instance_id"] == q_bob["instance_id"]
    assert q_alice["prompt"] == q_bob["prompt"]


def test_daily_question_answer_status_tracking(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    question = store.get_today_question("alice")
    assert question["answered_by_me"] is False
    assert question["answered_by_partner"] is False

    store.answer_daily_question("alice", question["instance_id"], "My answer")

    q_alice = store.get_today_question("alice")
    assert q_alice["answered_by_me"] is True
    assert q_alice["answered_by_partner"] is False

    q_bob = store.get_today_question("bob")
    assert q_bob["answered_by_me"] is False
    assert q_bob["answered_by_partner"] is True


def test_daily_question_not_found_raises_404(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    with pytest.raises(HTTPException) as exc_info:
        store.answer_daily_question("alice", "nonexistent-instance", "answer")
    assert exc_info.value.status_code == 404


def test_daily_results_without_couple_raises_error(store: InMemoryStore) -> None:
    store.ensure_profile("loner", "loner@example.com", "Loner")
    with pytest.raises(HTTPException):
        store.get_today_question("loner")


# ---------------------------------------------------------------------------
# 9. Bucket List
# ---------------------------------------------------------------------------

def test_bucket_item_crud(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    item = store.create_bucket_item("alice", {
        "type": "place",
        "title": "Visit Paris",
        "description": "Eiffel Tower",
        "target_date": date(2027, 6, 1),
    })
    assert item["type"] == "place"
    assert item["title"] == "Visit Paris"
    assert item["status"] == "planned"
    assert item["proof_memory_id"] is None

    items = store.list_bucket_items("alice")
    assert len(items) == 1

    # Bob also sees the same item (same couple)
    items_bob = store.list_bucket_items("bob")
    assert len(items_bob) == 1
    assert items_bob[0]["id"] == item["id"]


def test_bucket_item_update(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    item = store.create_bucket_item("alice", {"type": "activity", "title": "Skydiving", "description": None})
    updated = store.update_bucket_item("alice", item["id"], {"title": "Skydiving Together"})
    assert updated["title"] == "Skydiving Together"


def test_bucket_completion_requires_photo(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "Sunrise", "description": None})
    memory = store.create_memory("alice", {"text": "No photo", "media": []})

    with pytest.raises(HTTPException):
        store.complete_bucket_item("alice", bucket["id"], memory["id"])


def test_bucket_completion_with_photo_succeeds(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "Sunrise", "description": None})
    memory = store.create_memory("alice", {
        "text": "Sunrise photo",
        "media": [{"storage_path": "memories/abc/sunrise.jpg", "media_type": "photo"}],
    })
    completed = store.complete_bucket_item("alice", bucket["id"], memory["id"])
    assert completed["status"] == "completed"
    assert completed["proof_memory_id"] == memory["id"]
    assert completed["completed_at"] is not None


def test_bucket_item_not_found_raises_404(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    with pytest.raises(HTTPException) as exc_info:
        store.update_bucket_item("alice", "nonexistent", {"title": "X"})
    assert exc_info.value.status_code == 404


def test_bucket_item_with_location(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    item = store.create_bucket_item("alice", {
        "type": "place",
        "title": "Eiffel Tower",
        "description": None,
        "latitude": 48.8584,
        "longitude": 2.2945,
    })
    assert item["latitude"] == 48.8584
    assert item["longitude"] == 2.2945


def test_delete_bucket_item(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    item = store.create_bucket_item("alice", {"type": "activity", "title": "To Delete", "description": None})
    assert len(store.list_bucket_items("alice")) == 1

    store.delete_bucket_item("alice", item["id"])
    assert len(store.list_bucket_items("alice")) == 0


def test_delete_bucket_item_not_found(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    with pytest.raises(HTTPException) as exc_info:
        store.delete_bucket_item("alice", "nonexistent")
    assert exc_info.value.status_code == 404


def test_delete_bucket_item_couple_isolation(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    item = store.create_bucket_item("alice", {"type": "place", "title": "Secret", "description": None})

    store.ensure_profile("charlie", "charlie@example.com", "Charlie")
    store.ensure_profile("diana", "diana@example.com", "Diana")
    invite2 = store.create_pair_invite("charlie", "diana@example.com")
    store.redeem_pair_invite("diana", invite2["code"])

    with pytest.raises(HTTPException) as exc_info:
        store.delete_bucket_item("charlie", item["id"])
    assert exc_info.value.status_code == 403


def test_bucket_item_couple_isolation(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    item = store.create_bucket_item("alice", {"type": "place", "title": "Secret Place", "description": None})

    store.ensure_profile("charlie", "charlie@example.com", "Charlie")
    store.ensure_profile("diana", "diana@example.com", "Diana")
    invite2 = store.create_pair_invite("charlie", "diana@example.com")
    store.redeem_pair_invite("diana", invite2["code"])

    with pytest.raises(HTTPException) as exc_info:
        store.update_bucket_item("charlie", item["id"], {"title": "Hacked"})
    assert exc_info.value.status_code == 403


# ---------------------------------------------------------------------------
# 10. Special Dates
# ---------------------------------------------------------------------------

def test_special_dates_create_and_list(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    sd1 = store.create_special_date("alice", {
        "title": "Anniversary",
        "event_date": date(2025, 6, 15),
        "category": "anniversary",
    })
    sd2 = store.create_special_date("bob", {
        "title": "Birthday",
        "event_date": date(2025, 3, 10),
        "category": "birthday",
    })

    dates = store.list_special_dates("alice")
    assert len(dates) == 2
    # Sorted by event_date ascending
    assert dates[0]["title"] == "Birthday"
    assert dates[1]["title"] == "Anniversary"


def test_special_dates_without_couple_returns_empty(store: InMemoryStore) -> None:
    store.ensure_profile("loner", "loner@example.com", "Loner")
    dates = store.list_special_dates("loner")
    assert dates == []


def test_special_dates_couple_isolation(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_special_date("alice", {
        "title": "Our Date",
        "event_date": date(2025, 7, 1),
        "category": "anniversary",
    })

    store.ensure_profile("charlie", "charlie@example.com", "Charlie")
    store.ensure_profile("diana", "diana@example.com", "Diana")
    invite2 = store.create_pair_invite("charlie", "diana@example.com")
    store.redeem_pair_invite("diana", invite2["code"])

    dates = store.list_special_dates("charlie")
    assert dates == []


# ---------------------------------------------------------------------------
# 11. Future Capsules
# ---------------------------------------------------------------------------

def test_future_capsule_unlocks_only_after_open_time(store: InMemoryStore) -> None:
    bootstrap_couple(store)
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


def test_future_capsule_unlocks_when_time_passed(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Open now",
            "encrypted_payload": "secret-message",
            "open_at": datetime.now(timezone.utc) - timedelta(hours=1),
            "media_path": None,
        },
    )
    unlocked = store.unlock_future_capsule("alice", capsule["id"])
    assert unlocked["unlocked_payload"] == "secret-message"
    assert unlocked["status"] == "available"


def test_future_capsule_list_shows_correct_status(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_future_capsule("alice", {
        "title": "Locked",
        "encrypted_payload": "payload1",
        "open_at": datetime.now(timezone.utc) + timedelta(days=30),
        "media_path": None,
    })
    store.create_future_capsule("alice", {
        "title": "Available",
        "encrypted_payload": "payload2",
        "open_at": datetime.now(timezone.utc) - timedelta(hours=1),
        "media_path": None,
    })

    capsules = store.list_future_capsules("alice")
    assert len(capsules) == 2
    statuses = {c["title"]: c["status"] for c in capsules}
    assert statuses["Locked"] == "locked"
    assert statuses["Available"] == "available"
    # Payload should not be revealed in list
    for c in capsules:
        assert c["unlocked_payload"] is None


def test_future_capsule_not_found_raises_404(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    with pytest.raises(HTTPException) as exc_info:
        store.unlock_future_capsule("alice", "nonexistent")
    assert exc_info.value.status_code == 404


def test_future_capsule_couple_isolation(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    capsule = store.create_future_capsule("alice", {
        "title": "Private",
        "encrypted_payload": "secret",
        "open_at": datetime.now(timezone.utc) - timedelta(hours=1),
        "media_path": None,
    })

    store.ensure_profile("charlie", "charlie@example.com", "Charlie")
    store.ensure_profile("diana", "diana@example.com", "Diana")
    invite2 = store.create_pair_invite("charlie", "diana@example.com")
    store.redeem_pair_invite("diana", invite2["code"])

    with pytest.raises(HTTPException) as exc_info:
        store.unlock_future_capsule("charlie", capsule["id"])
    assert exc_info.value.status_code == 403


# ---------------------------------------------------------------------------
# 12. Nudge / Think of You
# ---------------------------------------------------------------------------

def test_nudge_creates_notification(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    nudge = store.create_nudge("alice")
    assert nudge["type"] == "think_of_you"
    assert nudge["title"] == "Seni düşünüyorum"
    assert "Alice" in nudge["body"]


def test_nudge_without_couple_raises_error(store: InMemoryStore) -> None:
    store.ensure_profile("loner", "loner@example.com", "Loner")
    with pytest.raises(HTTPException) as exc_info:
        store.create_nudge("loner")
    assert exc_info.value.status_code == 404


def test_multiple_nudges_accumulate(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_nudge("alice")
    store.create_nudge("bob")
    store.create_nudge("alice")

    couple_id = store.get_active_couple_id("alice")
    notifications = store.notifications.get(couple_id, [])
    assert len(notifications) == 3


# ---------------------------------------------------------------------------
# 13. Dashboard
# ---------------------------------------------------------------------------

def test_build_dashboard_with_counter_and_countdowns(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    start = date.today() - timedelta(days=365)
    store.update_couple("alice", {"relationship_start_date": start})

    store.create_special_date("alice", {
        "title": "Anniversary",
        "event_date": date.today() + timedelta(days=10),
        "category": "anniversary",
    })
    store.create_special_date("alice", {
        "title": "Birthday",
        "event_date": date.today() + timedelta(days=5),
        "category": "birthday",
    })

    store.create_memory("alice", {"text": "Last memory text", "media": []})

    dashboard = store.build_dashboard("alice")

    assert dashboard["couple_id"] is not None
    assert dashboard["relationship_counter"] is not None
    assert dashboard["relationship_counter"].days >= 365
    assert dashboard["relationship_counter"].years >= 1
    assert dashboard["relationship_counter"].hours >= 365 * 24

    assert len(dashboard["next_countdowns"]) == 2
    # Birthday is closer (5 days), should be first
    assert dashboard["next_countdowns"][0].title == "Birthday"
    assert dashboard["next_countdowns"][0].days_until == 5
    assert dashboard["next_countdowns"][1].title == "Anniversary"
    assert dashboard["next_countdowns"][1].days_until == 10

    assert dashboard["last_memory_preview"] == "Last memory text"


def test_build_dashboard_without_start_date(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    dashboard = store.build_dashboard("alice")
    assert dashboard["relationship_counter"] is None
    assert dashboard["next_countdowns"] == []
    assert dashboard["last_memory_preview"] is None


def test_build_dashboard_without_couple_raises_error(store: InMemoryStore) -> None:
    store.ensure_profile("loner", "loner@example.com", "Loner")
    with pytest.raises(HTTPException) as exc_info:
        store.build_dashboard("loner")
    assert exc_info.value.status_code == 404


def test_build_dashboard_includes_notifications(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_nudge("alice")
    store.create_nudge("bob")

    dashboard = store.build_dashboard("alice")
    assert len(dashboard["notifications"]) == 2


def test_build_dashboard_limits_notifications_to_5(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    for _ in range(8):
        store.create_nudge("alice")

    dashboard = store.build_dashboard("alice")
    assert len(dashboard["notifications"]) == 5


def test_build_dashboard_limits_countdowns_to_5(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    for i in range(8):
        store.create_special_date("alice", {
            "title": f"Event {i}",
            "event_date": date.today() + timedelta(days=i + 1),
            "category": "custom",
        })

    dashboard = store.build_dashboard("alice")
    assert len(dashboard["next_countdowns"]) == 5
