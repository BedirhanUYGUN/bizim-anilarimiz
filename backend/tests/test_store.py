from __future__ import annotations

import calendar
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.schemas.couple import CoupleUpdateRequest, PairInviteRedeemRequest
from app.schemas.engagement import (
    BucketListItemCreateRequest,
    BucketListItemUpdateRequest,
    FutureCapsuleCreateRequest,
    SpecialDateCreateRequest,
    SpecialDateUpdateRequest,
)
from app.schemas.memory import MemoryCreateRequest, MemoryUpdateRequest
from app.schemas.profile import ProfileUpdateRequest
from app.services.store import (
    InMemoryStore,
    build_relationship_counter,
    capsule_min_open_date,
    generate_invite_code,
    relationship_breakdown,
    utcnow,
)


@pytest.fixture()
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


def test_redeem_invite_moves_creator_solo_memories_into_couple(store: InMemoryStore) -> None:
    """B-021 — attach_existing_memories=True ile redeem davet sahibinin solo
    anılarını yeni couple'a iliştirir (opt-in path)."""
    bootstrap_profiles(store)
    memory = store.create_memory("alice", {"text": "Prepared surprise", "media": []})
    assert memory["couple_id"] is None

    invite = store.create_pair_invite(
        "alice", "bob@example.com", attach_existing_memories=True
    )
    couple = store.redeem_pair_invite("bob", invite["code"])

    alice_memories = store.list_memories("alice", limit=10, offset=0)
    bob_memories = store.list_memories("bob", limit=10, offset=0)
    assert alice_memories[0]["id"] == memory["id"]
    assert alice_memories[0]["couple_id"] == couple["id"]
    assert bob_memories[0]["id"] == memory["id"]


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
    """S-005 — invalid/expired kod → 400 generic mesaj. Eski 404 davranışı
    enumeration oracle koruması için 400'e maskelendi (test adı tarihsel)."""
    bootstrap_profiles(store)
    with pytest.raises(HTTPException) as exc_info:
        store.redeem_pair_invite("bob", "NONEXISTABC")
    assert exc_info.value.status_code == 400
    assert "Geçersiz veya süresi dolmuş" in exc_info.value.detail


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


def test_create_pair_invite_refreshes_expired_unaccepted_invite(store: InMemoryStore) -> None:
    """B-030 — Süresi dolmuş ama kabul edilmemiş davet varken create_pair_invite
    hata vermeden mevcut satırı tazeler: yeni kod, yeni geçerlilik, duplicate yok.

    DatabaseStore tarafında migration 18'deki partial unique index süresi dolmuş
    kabul edilmemiş daveti reuse zorunlu kılar; InMemoryStore de aynı semantiğe
    hizalanır (yeni satır yerine satır yeniden kullanılır)."""
    bootstrap_profiles(store)
    first = store.create_pair_invite("alice", "bob@example.com")
    first_id = next(
        inv_id for inv_id, inv in store.invites.items() if inv["code"] == first["code"]
    )
    # Daveti elle süresi dolmuş yap (cleanup cron öncesi durum).
    store.invites[first_id]["expires_at"] = utcnow() - timedelta(hours=1)
    old_code = store.invites[first_id]["code"]

    second = store.create_pair_invite("alice", "bob@example.com")

    # Aynı satır yeniden kullanıldı; ikinci bir davet oluşmadı.
    assert len(store.invites) == 1
    assert second["id"] == first_id
    # Kod ve geçerlilik tazelendi.
    assert second["code"] != old_code
    assert store.invites[first_id]["expires_at"] > utcnow()
    assert store.invites[first_id]["accepted_by"] is None


def test_create_pair_invite_keeps_code_when_valid_invite_exists(store: InMemoryStore) -> None:
    """B-031 — GEÇERLİ kabul edilmemiş davet varken create_pair_invite tekrar
    çağrıldığında AYNI kod ve aynı expires_at döner (idempotency korunur). Aksi
    halde kullanıcının zaten paylaştığı kod geçersiz kalırdı. invitee_email ve
    attach_existing_memories yine güncellenebilir (B-021)."""
    bootstrap_profiles(store)
    first = store.create_pair_invite("alice", "bob@example.com", attach_existing_memories=False)
    first_id = next(
        inv_id for inv_id, inv in store.invites.items() if inv["code"] == first["code"]
    )
    first_expires_at = store.invites[first_id]["expires_at"]

    # Kullanıcı ekranı tekrar açıp toggle'ı değiştirip yeniden çağırır.
    second = store.create_pair_invite("alice", "carol@example.com", attach_existing_memories=True)

    # Tek satır; kod ve geçerlilik DEĞİŞMEDİ (paylaşılan kod korunur).
    assert len(store.invites) == 1
    assert second["id"] == first_id
    assert second["code"] == first["code"]
    assert store.invites[first_id]["expires_at"] == first_expires_at
    # invitee_email + attach toggle güncellenebilir.
    assert second["invitee_email"] == "carol@example.com"
    assert second["attach_existing_memories"] is True


def test_update_couple_fields(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    today = date.today()
    couple = store.update_couple("alice", {"relationship_start_date": today})
    assert couple["relationship_start_date"] == today


def test_update_couple_archive_returns_archived_payload(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    archived = store.update_couple("alice", {"status": "archived"})
    assert archived["status"] == "archived"
    # Sonrasında active couple sorgusu 404 vermeli
    with pytest.raises(HTTPException) as exc_info:
        store.get_couple("alice")
    assert exc_info.value.status_code == 404


def test_update_couple_returns_public_member_projection(store: InMemoryStore) -> None:
    """D2 + D-007 — PATCH /couple member listesi dolu döndürmeli, AMA `email` ve
    `notify_*` gibi private alanlar sızdırılmamalı (PublicCoupleMember projeksiyonu)."""
    bootstrap_couple(store)
    today = date.today()
    couple = store.update_couple("alice", {"relationship_start_date": today})

    assert len(couple["members"]) == 2
    member_ids = {member["id"] for member in couple["members"]}
    assert member_ids == {"alice", "bob"}
    member_names = {member["full_name"] for member in couple["members"]}
    assert member_names == {"Alice", "Bob"}
    # D-007: public projeksiyon sözleşmesi — hassas alanlar dışarıda.
    for member in couple["members"]:
        assert "email" not in member
        assert "notify_nostalgia" not in member
        assert "notify_capsules" not in member
        assert "notify_memory_activity" not in member
        assert "notify_bucket_activity" not in member
        assert "notification_enabled" not in member
        # joined_at couple bağlamı; profil created_at değil.
        assert "joined_at" in member
        assert member["joined_at"] is not None


def test_update_couple_archived_sets_left_at_on_members(store: InMemoryStore) -> None:
    """D1 — active→archived geçişinde member rows'unun left_at'i set olmalı."""
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")

    before = utcnow()
    store.update_couple("alice", {"status": "archived"})
    after = utcnow()

    memberships = store.couples[couple_id].get("memberships", {})
    assert set(memberships.keys()) == {"alice", "bob"}
    for member_id in ("alice", "bob"):
        left_at = memberships[member_id]["left_at"]
        assert left_at is not None
        assert before <= left_at <= after


def test_update_couple_no_op_archive_does_not_re_touch_left_at(store: InMemoryStore) -> None:
    """D1 defansif — archive→archive ikinci çağrı orijinal left_at'i ezmemeli."""
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    store.update_couple("alice", {"status": "archived"})
    first_left_at = store.couples[couple_id]["memberships"]["alice"]["left_at"]

    # Aynı archive payload'ı tekrar gönderildiğinde get_active_couple_id None döner;
    # bu yüzden ikinci update_couple çağrısı zaten 404 verir. left_at bozulmaz.
    with pytest.raises(HTTPException) as exc_info:
        store.update_couple("alice", {"status": "archived"})
    assert exc_info.value.status_code == 404

    second_left_at = store.couples[couple_id]["memberships"]["alice"]["left_at"]
    assert second_left_at == first_left_at


def test_supabase_swap_couple_scope_in_path_archive_and_restore() -> None:
    """S-009 Faz 4 — archive ↔ restore arası storage path swap helper'ı.

    Archive yönü: `{bucket}/{couple_id}/...` → `{bucket}/archived-{couple_id}/...`
    Restore yönü: tam tersi. Beklenen formatta olmayan path → None (defansif).
    """
    from app.services.db_store import DatabaseStore

    swap = DatabaseStore._swap_couple_scope_in_path
    couple_id = "11111111-1111-1111-1111-111111111111"

    # Archive yönü
    assert swap(
        f"memories/{couple_id}/abc-photo.jpg", couple_id=couple_id, archive=True
    ) == f"memories/archived-{couple_id}/abc-photo.jpg"
    assert swap(
        f"capsules/{couple_id}/xyz-clip.mp4", couple_id=couple_id, archive=True
    ) == f"capsules/archived-{couple_id}/xyz-clip.mp4"

    # Restore yönü
    assert swap(
        f"memories/archived-{couple_id}/abc-photo.jpg",
        couple_id=couple_id,
        archive=False,
    ) == f"memories/{couple_id}/abc-photo.jpg"

    # Path bu couple'a ait değil → None (idempotent skip).
    assert (
        swap("memories/other-uuid/abc-photo.jpg", couple_id=couple_id, archive=True)
        is None
    )
    # Restore çağrısı aktif path üzerinde → None (zaten restored).
    assert (
        swap(
            f"memories/{couple_id}/abc-photo.jpg",
            couple_id=couple_id,
            archive=False,
        )
        is None
    )
    # Boş / malformed path → None.
    assert swap("", couple_id=couple_id, archive=True) is None
    assert swap("memories", couple_id=couple_id, archive=True) is None
    assert swap(f"memories/{couple_id}", couple_id=couple_id, archive=True) is None


def test_redeem_invite_after_archive_succeeds(store: InMemoryStore) -> None:
    """D1 — couple archive'landıktan sonra A yeni bir davet redeem edebilmeli."""
    bootstrap_couple(store)
    old_couple_id = store.get_active_couple_id("alice")
    store.update_couple("alice", {"status": "archived"})

    store.ensure_profile("carol", "carol@example.com", "Carol")
    new_invite = store.create_pair_invite("carol", "alice@example.com")
    new_couple = store.redeem_pair_invite("alice", new_invite["code"])

    assert new_couple["id"] != old_couple_id
    assert new_couple["status"] == "active"
    assert {m["id"] for m in new_couple["members"]} == {"alice", "carol"}

    old_memberships = store.couples[old_couple_id].get("memberships", {})
    assert old_memberships["alice"]["left_at"] is not None
    assert old_memberships["bob"]["left_at"] is not None


def test_redeem_invite_idempotent_under_double_call(store: InMemoryStore) -> None:
    """D4 + Paket 1 sözleşmesi — Aynı kodla ikinci redeem çağrısı 409 verir
    (kullanılmış davet net olarak ayrıştırılır)."""
    bootstrap_profiles(store)
    store.ensure_profile("carol", "carol@example.com", "Carol")
    invite = store.create_pair_invite("alice", "bob@example.com")

    store.redeem_pair_invite("bob", invite["code"])

    with pytest.raises(HTTPException) as exc_info:
        store.redeem_pair_invite("carol", invite["code"])
    # S-005: kullanılmış kod → 400 generic mesaj (eski 409 maskelendi).
    assert exc_info.value.status_code == 400
    assert "Geçersiz veya süresi dolmuş" in exc_info.value.detail


def test_export_memories_returns_metadata(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_memory(
        "alice",
        {"text": "İlk anı", "happened_at": None, "media": []},
    )
    store.create_memory(
        "bob",
        {"text": "Bob'un anısı", "happened_at": None, "media": []},
    )
    memories, media_bytes = store.export_memories("alice")
    assert len(memories) == 2
    texts = {m["text"] for m in memories}
    assert texts == {"İlk anı", "Bob'un anısı"}
    # InMemoryStore binary medya tutmuyor
    assert media_bytes == {}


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


def test_ensure_profile_does_not_overwrite_existing(store: InMemoryStore) -> None:
    """S-012: profile takeover korumasi.

    /auth/session/supabase body uzerinden gelen ikinci email/full_name
    var olan profili degistirmemeli. Sadece BOS alanlari doldurmali.
    """
    store.ensure_profile("user1", "user1@example.com", "User One")
    # Saldirgan farkli email/full_name ile yeniden ensure cagiriyor.
    profile = store.ensure_profile("user1", "attacker@evil.com", "Attacker Name")
    assert profile["email"] == "user1@example.com"
    assert profile["full_name"] == "User One"


def test_get_profile_not_found_raises_404(store: InMemoryStore) -> None:
    with pytest.raises(HTTPException) as exc_info:
        store.get_profile("nobody")
    assert exc_info.value.status_code == 404


def test_update_profile(store: InMemoryStore) -> None:
    store.ensure_profile("alice", "alice@example.com", "Alice")
    updated = store.update_profile("alice", {"full_name": "Alice Updated"})
    assert updated["full_name"] == "Alice Updated"
    assert updated["email"] == "alice@example.com"


def test_profile_notification_preferences_default_to_enabled(store: InMemoryStore) -> None:
    profile = store.ensure_profile("alice", "alice@example.com", "Alice")

    assert profile["notification_enabled"] is True
    assert profile["notify_nostalgia"] is True
    assert profile["notify_capsules"] is True
    assert profile["notify_memory_activity"] is True
    assert profile["notify_bucket_activity"] is True


def test_update_profile_notification_preferences(store: InMemoryStore) -> None:
    store.ensure_profile("alice", "alice@example.com", "Alice")

    updated = store.update_profile(
        "alice",
        {
            "notify_nostalgia": False,
            "notify_capsules": False,
            "notify_memory_activity": False,
            "notify_bucket_activity": False,
        },
    )

    assert updated["notify_nostalgia"] is False
    assert updated["notify_capsules"] is False
    assert updated["notify_memory_activity"] is False
    assert updated["notify_bucket_activity"] is False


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
    couple_id = store.get_active_couple_id("alice")
    memory = store.create_memory("alice", {
        "text": "Photo memory",
        "media": [
            {"storage_path": f"memories/{couple_id}/photo.jpg", "media_type": "photo"},
            {"storage_path": f"memories/{couple_id}/video.mp4", "media_type": "video"},
        ],
    })
    assert len(memory["media"]) == 2
    assert memory["media"][0]["media_type"] == "photo"
    assert memory["media"][1]["media_type"] == "video"
    assert memory["media"][0]["storage_path"] == f"memories/{couple_id}/photo.jpg"
    # url alani mobile icin zaten dolu gelmeli (InMemoryStore fallback)
    assert memory["media"][0]["url"] is not None
    assert memory["media"][1]["url"] is not None


def test_create_memory_media_includes_url_and_thumbnail(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    memory = store.create_memory("alice", {
        "text": "Thumbnail test",
        "media": [
            {
                "storage_path": f"memories/{couple_id}/photo.jpg",
                "media_type": "photo",
                "thumbnail_path": f"memories/{couple_id}/photo_thumb.jpg",
            },
            {
                "storage_path": f"memories/{couple_id}/photo2.jpg",
                "media_type": "photo",
            },
        ],
    })
    assert memory["media"][0]["url"] is not None
    assert memory["media"][0]["thumbnail_url"] == f"memories/{couple_id}/photo_thumb.jpg"
    assert memory["media"][1]["url"] is not None
    assert memory["media"][1]["thumbnail_url"] is None


def test_add_memory_media_includes_url(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    memory = store.create_memory("alice", {"text": "Append test", "media": []})
    updated = store.add_memory_media("alice", memory["id"], [
        {"storage_path": f"memories/{couple_id}/new.jpg", "media_type": "photo"},
    ])
    appended = updated["media"][-1]
    assert appended["url"] is not None
    assert appended["storage_path"] == f"memories/{couple_id}/new.jpg"


def test_create_memory_without_text_or_media_fails(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    with pytest.raises(HTTPException) as exc_info:
        store.create_memory("alice", {"text": None, "media": []})
    assert exc_info.value.status_code == 400


def test_create_memory_without_couple_creates_solo_memory(store: InMemoryStore) -> None:
    store.ensure_profile("loner", "loner@example.com", "Loner")
    memory = store.create_memory("loner", {"text": "Alone", "media": []})

    assert memory["couple_id"] is None
    assert store.list_memories("loner", limit=10, offset=0)[0]["id"] == memory["id"]


def test_create_memory_respects_partner_memory_notification_preference(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    store.update_profile("bob", {"notify_memory_activity": False})

    store.create_memory("alice", {"text": "Hidden from notifications", "media": []})
    assert store.notifications.get(couple_id, []) == []

    store.update_profile("bob", {"notify_memory_activity": True})
    store.create_memory("alice", {"text": "Visible notification", "media": []})

    notifications = store.notifications.get(couple_id, [])
    assert len(notifications) == 1
    assert notifications[0]["recipient_profile_id"] == "bob"
    assert notifications[0]["type"] == "memory_activity"
    assert notifications[0]["title"] == "Yeni anı paylaşıldı"


def test_create_upload_presign_uses_user_scope_for_solo_memory_media(store: InMemoryStore) -> None:
    store.ensure_profile("loner", "loner@example.com", "Loner")
    presign = store.create_upload_presign("loner", "photo.jpg", "memories")

    assert presign["storage_path"].startswith("memories/loner/")
    memory = store.create_memory(
        "loner",
        {
            "text": "Prepared photo",
            "media": [{"storage_path": presign["storage_path"], "media_type": "photo"}],
        },
    )
    assert memory["media"][0]["storage_path"] == presign["storage_path"]


def test_create_memory_rejects_media_path_outside_couple(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    with pytest.raises(HTTPException) as exc_info:
        store.create_memory("alice", {
            "text": "Bad path",
            "media": [{"storage_path": "memories/other-couple/photo.jpg", "media_type": "photo"}],
        })
    assert exc_info.value.status_code == 400


def test_create_memory_rejects_media_thumbnail_outside_couple(store: InMemoryStore) -> None:
    bootstrap_profiles(store)
    with pytest.raises(HTTPException) as exc_info:
        store.create_memory("alice", {
            "text": "Bad thumbnail",
            "media": [
                {
                    "storage_path": "memories/alice/photo.jpg",
                    "media_type": "photo",
                    "thumbnail_path": "memories/other-couple/thumb.jpg",
                }
            ],
        })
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

    result = store.delete_memory("alice", memory["id"])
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
    # delete returns False for inaccessible memories so routes can answer with a generic 404.
    result = store.delete_memory("charlie", memory["id"])
    assert result is False

    # Original memory still accessible to its owners
    fetched = store.get_memory("alice", memory["id"])
    assert fetched["id"] == memory["id"]


def test_delete_memory_nonexistent_returns_false(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    result = store.delete_memory("alice", "nonexistent-id")
    assert result is False


def test_delete_solo_memory_success(store: InMemoryStore) -> None:
    store.ensure_profile("loner", "loner@example.com", "Loner")
    memory = store.create_memory("loner", {"text": "Solo draft", "media": []})

    result = store.delete_memory("loner", memory["id"])
    assert result is True

    with pytest.raises(HTTPException) as exc_info:
        store.get_memory("loner", memory["id"])
    assert exc_info.value.status_code == 404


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
    couple_id = store.get_active_couple_id("alice")
    memory = store.create_memory("alice", {
        "text": "Media delete test",
        "media": [
            {"storage_path": f"memories/{couple_id}/photo1.jpg", "media_type": "photo"},
            {"storage_path": f"memories/{couple_id}/photo2.jpg", "media_type": "photo"},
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
    couple_id = store.get_active_couple_id("alice")
    memory = store.create_memory("alice", {
        "text": "Starting with one photo",
        "media": [
            {"storage_path": f"memories/{couple_id}/first.jpg", "media_type": "photo"},
        ],
    })
    assert len(memory["media"]) == 1

    updated = store.add_memory_media("alice", memory["id"], [
        {"storage_path": f"memories/{couple_id}/second.jpg", "media_type": "photo"},
        {"storage_path": f"memories/{couple_id}/third.mp4", "media_type": "video"},
    ])

    assert len(updated["media"]) == 3
    storage_paths = [item["storage_path"] for item in updated["media"]]
    assert f"memories/{couple_id}/first.jpg" in storage_paths
    assert f"memories/{couple_id}/second.jpg" in storage_paths
    assert f"memories/{couple_id}/third.mp4" in storage_paths


def test_add_memory_media_rejects_foreign_couple(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Ours", "media": []})

    store.ensure_profile("stranger", "s@e.com", "Stranger")
    with pytest.raises(HTTPException) as exc_info:
        store.add_memory_media("stranger", memory["id"], [
            {"storage_path": "memories/hack/x.jpg", "media_type": "photo"},
        ])
    assert exc_info.value.status_code in (403, 404)


def test_add_memory_media_rejects_path_outside_couple(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Ours", "media": []})

    with pytest.raises(HTTPException) as exc_info:
        store.add_memory_media("alice", memory["id"], [
            {"storage_path": "memories/other-couple/x.jpg", "media_type": "photo"},
        ])
    assert exc_info.value.status_code == 400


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


def test_memories_map_includes_solo_location_memories(store: InMemoryStore) -> None:
    store.ensure_profile("loner", "loner@example.com", "Loner")
    store.create_memory(
        "loner",
        {
            "text": "Surprise location",
            "latitude": 41.0082,
            "longitude": 28.9784,
            "media": [],
        },
    )

    pins = store.memories_map("loner")
    assert len(pins) == 1
    assert pins[0]["caption"] == "Surprise location"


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
# 8. Bucket List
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
    couple_id = store.get_active_couple_id("alice")
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "Sunrise", "description": None})
    memory = store.create_memory("alice", {
        "text": "Sunrise photo",
        "media": [{"storage_path": f"memories/{couple_id}/sunrise.jpg", "media_type": "photo"}],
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


def test_create_bucket_item_respects_partner_bucket_notification_preference(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    store.update_profile("bob", {"notify_bucket_activity": False})

    store.create_bucket_item("alice", {"type": "activity", "title": "No alert", "description": None})
    assert store.notifications.get(couple_id, []) == []

    store.update_profile("bob", {"notify_bucket_activity": True})
    store.create_bucket_item("alice", {"type": "activity", "title": "Alert", "description": None})

    notifications = store.notifications.get(couple_id, [])
    assert len(notifications) == 1
    assert notifications[0]["recipient_profile_id"] == "bob"
    assert notifications[0]["type"] == "bucket_activity"
    assert notifications[0]["title"] == "Yeni hedef eklendi"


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
    store.create_special_date("alice", {
        "title": "Anniversary",
        "event_date": date(2020, 6, 15),
        "category": "anniversary",
    })
    store.create_special_date("bob", {
        "title": "Birthday",
        "event_date": date(2020, 3, 10),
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
        "event_date": date(2020, 7, 1),
        "category": "anniversary",
    })

    store.ensure_profile("charlie", "charlie@example.com", "Charlie")
    store.ensure_profile("diana", "diana@example.com", "Diana")
    invite2 = store.create_pair_invite("charlie", "diana@example.com")
    store.redeem_pair_invite("diana", invite2["code"])

    dates = store.list_special_dates("charlie")
    assert dates == []


# ---------------------------------------------------------------------------
# 10b. Special Dates — B1 category enum
# ---------------------------------------------------------------------------

def test_create_special_date_with_invalid_category_rejected() -> None:
    with pytest.raises(ValidationError):
        SpecialDateCreateRequest(
            title="Kebap günü",
            event_date=date(2020, 6, 15),
            category="kebap",  # type: ignore[arg-type]
        )


def test_create_special_date_with_valid_categories() -> None:
    for category, event in [
        ("anniversary", date(2020, 6, 15)),
        ("birthday", date(1995, 4, 20)),
        ("special", date(2030, 1, 1)),
    ]:
        req = SpecialDateCreateRequest(
            title="OK",
            event_date=event,
            category=category,  # type: ignore[arg-type]
        )
        assert req.category == category


# ---------------------------------------------------------------------------
# 10c. Special Dates — B2 event_date / category cross-field rules
# ---------------------------------------------------------------------------

def test_create_anniversary_with_future_date_rejected() -> None:
    with pytest.raises(ValidationError) as exc_info:
        SpecialDateCreateRequest(
            title="Yıl dönümü",
            event_date=date.today() + timedelta(days=1),
            category="anniversary",
        )
    assert "gelecekte olamaz" in str(exc_info.value)


def test_create_birthday_with_future_date_rejected() -> None:
    with pytest.raises(ValidationError) as exc_info:
        SpecialDateCreateRequest(
            title="Doğum günü",
            event_date=date.today() + timedelta(days=30),
            category="birthday",
        )
    assert "gelecekte olamaz" in str(exc_info.value)


def test_create_special_with_future_date_accepted() -> None:
    req = SpecialDateCreateRequest(
        title="Planlı yemek",
        event_date=date.today() + timedelta(days=60),
        category="special",
    )
    assert req.category == "special"


def test_create_anniversary_with_today_accepted() -> None:
    req = SpecialDateCreateRequest(
        title="Bugün başladık",
        event_date=date.today(),
        category="anniversary",
    )
    assert req.event_date == date.today()


def test_update_anniversary_event_date_to_future_rejected(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    sd = store.create_special_date("alice", {
        "title": "Yıl dönümü",
        "event_date": date(2020, 6, 15),
        "category": "anniversary",
    })
    # Pydantic katmanından geçen partial payload simülasyonu: yalnızca event_date.
    payload = SpecialDateUpdateRequest(
        event_date=date.today() + timedelta(days=10),
    ).model_dump(exclude_unset=True)
    with pytest.raises(HTTPException) as exc_info:
        store.update_special_date("alice", sd["id"], payload)
    assert exc_info.value.status_code == 400
    assert "gelecekte olamaz" in exc_info.value.detail


# ---------------------------------------------------------------------------
# 10d. Special Dates — B3 dashboard countdown logic
# ---------------------------------------------------------------------------

def test_dashboard_anniversary_in_past_shows_next_occurrence(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    past_event = date(date.today().year - 5, 8, 15)
    store.create_special_date("alice", {
        "title": "5 yıllık yıl dönümü",
        "event_date": past_event,
        "category": "anniversary",
    })

    dashboard = store.build_dashboard("alice")
    assert len(dashboard["next_countdowns"]) == 1
    card = dashboard["next_countdowns"][0]
    assert 0 <= card.days_until <= 366
    assert card.next_occurrence_date is not None
    assert card.next_occurrence_date.month == 8
    assert card.next_occurrence_date.day == 15
    assert card.next_occurrence_date >= date.today()


def test_dashboard_birthday_in_past_shows_next_occurrence(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_special_date("alice", {
        "title": "Doğum günü",
        "event_date": date(1995, 4, 20),
        "category": "birthday",
    })

    dashboard = store.build_dashboard("alice")
    assert len(dashboard["next_countdowns"]) == 1
    card = dashboard["next_countdowns"][0]
    assert 0 <= card.days_until <= 366
    assert card.next_occurrence_date is not None
    assert card.next_occurrence_date.month == 4
    assert card.next_occurrence_date.day == 20


def test_dashboard_special_in_future_included(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_special_date("alice", {
        "title": "Konser",
        "event_date": date.today() + timedelta(days=45),
        "category": "special",
    })

    dashboard = store.build_dashboard("alice")
    assert len(dashboard["next_countdowns"]) == 1
    card = dashboard["next_countdowns"][0]
    assert card.days_until == 45
    assert card.next_occurrence_date is None


def test_dashboard_special_in_past_excluded(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_special_date("alice", {
        "title": "Geçmiş tatil",
        "event_date": date.today() - timedelta(days=10),
        "category": "special",
    })

    dashboard = store.build_dashboard("alice")
    assert dashboard["next_countdowns"] == []


def test_dashboard_sort_ascending_by_days_until(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_special_date("alice", {
        "title": "Konser",
        "event_date": date.today() + timedelta(days=60),
        "category": "special",
    })
    store.create_special_date("alice", {
        "title": "Akşam yemeği",
        "event_date": date.today() + timedelta(days=3),
        "category": "special",
    })
    store.create_special_date("alice", {
        "title": "Hafta sonu",
        "event_date": date.today() + timedelta(days=20),
        "category": "special",
    })

    dashboard = store.build_dashboard("alice")
    titles = [card.title for card in dashboard["next_countdowns"]]
    assert titles == ["Akşam yemeği", "Hafta sonu", "Konser"]


def test_dashboard_feb_29_birthday_in_non_leap_year(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_special_date("alice", {
        "title": "29 Şubat doğumlu",
        "event_date": date(2000, 2, 29),
        "category": "birthday",
    })

    dashboard = store.build_dashboard("alice")
    card = dashboard["next_countdowns"][0]
    next_occ = card.next_occurrence_date
    assert next_occ is not None
    # 2026 ve 2027 artık yıl değil → bir sonraki tekrar Şubat 28 olmalı.
    # Mayıs 27, 2026'da bakıldığında bir sonraki tekrar 2027-02-28 olur.
    assert next_occ.month == 2
    if next_occ.year == 2028:
        # 2028 artık yıl → 29 Şubat
        assert next_occ.day == 29
    else:
        # 2027 gibi non-leap → 28 Şubat fallback
        assert next_occ.day == 28


# ---------------------------------------------------------------------------
# 11. Future Capsules
# ---------------------------------------------------------------------------

# Kontrat karar 2-3: kullanıcı yalnızca açılış GÜNÜNÜ seçer; "en erken yarın".
#
# "Yarın" oluşturanın saat diliminde hesaplanır (profil varsayılanı
# Europe/Istanbul, UTC+3). UTC'ye göre hesaplarsak testler günün belirli
# saatlerinde kırılır: UTC 21:00'den sonra İstanbul'da gün çoktan dönmüştür ve
# "UTC yarını" artık geçerli bir açılış günü değildir. Bu yüzden tarihler
# uygulamanın kendi yardımcısından türetilir.
CAPSULE_TIMEZONE = "Europe/Istanbul"


def _capsule_future_date(days: int = 2) -> date:
    """Kabul edilen en erken günden `days - 1` gün sonrası.

    `_capsule_future_date(1)` = en erken kabul edilen gün.
    """
    return capsule_min_open_date(CAPSULE_TIMEZONE) + timedelta(days=days - 1)


def _backdate_capsule(store: InMemoryStore, capsule_id: str, *, minutes: int = 1) -> None:
    """Açılmaya hazır (available) durumu simülasyonu: stored open_at'i geçmişe çek."""
    store.future_capsules[capsule_id]["open_at"] = utcnow() - timedelta(minutes=minutes)


def test_future_capsule_unlocks_only_after_open_time(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Open later",
            "payload": "cipher-text",
            "open_at": _capsule_future_date(2),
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
            "payload": "secret-message",
            "open_at": _capsule_future_date(2),
            "media_path": None,
        },
    )
    _backdate_capsule(store, capsule["id"], minutes=60)
    unlocked = store.unlock_future_capsule("alice", capsule["id"])
    assert unlocked["payload"] == "secret-message"
    # DatabaseStore paritesi: açılan kapsül "opened" döner ("available" değil).
    assert unlocked["status"] == "opened"


def test_future_capsule_list_shows_correct_status(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.create_future_capsule("alice", {
        "title": "Locked",
        "payload": "payload1",
        "open_at": _capsule_future_date(30),
        "media_path": None,
    })
    available = store.create_future_capsule("alice", {
        "title": "Available",
        "payload": "payload2",
        "open_at": _capsule_future_date(2),
        "media_path": None,
    })
    _backdate_capsule(store, available["id"], minutes=60)

    capsules = store.list_future_capsules("alice")
    assert len(capsules) == 2
    statuses = {c["title"]: c["status"] for c in capsules}
    assert statuses["Locked"] == "locked"
    assert statuses["Available"] == "available"
    # Payload should not be revealed in list
    for c in capsules:
        assert c["payload"] is None


def test_future_capsule_opened_status_preserved_when_open_at_past(store: InMemoryStore) -> None:
    """B-031 — Saklı durumu "opened" olan ve open_at'i geçmişte kalan kapsül
    "opened" döner ("available"'a düşmez). DatabaseStore._normalize_capsule
    paritesi: yalnızca "locked" → "available" yükseltilir, "opened" korunur.
    Aksi halde açılmış kapsül dev'de tekrar açılabilir görünürdü."""
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Opened capsule",
            "payload": "opened-stays-opened",
            "open_at": _capsule_future_date(2),
            "media_path": None,
        },
    )
    _backdate_capsule(store, capsule["id"], minutes=60)
    store.unlock_future_capsule("alice", capsule["id"])
    # Saklı durum gerçekten "opened" ve open_at geçmişte.
    assert store.future_capsules[capsule["id"]]["status"] == "opened"

    listed = {c["title"]: c for c in store.list_future_capsules("alice")}
    assert listed["Opened capsule"]["status"] == "opened"
    # Liste yüzeyinde payload yine açığa çıkmaz.
    assert listed["Opened capsule"]["payload"] is None


def test_future_capsule_not_found_raises_404(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    with pytest.raises(HTTPException) as exc_info:
        store.unlock_future_capsule("alice", "nonexistent")
    assert exc_info.value.status_code == 404


def test_future_capsule_couple_isolation(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    capsule = store.create_future_capsule("alice", {
        "title": "Private",
        "payload": "secret",
        "open_at": _capsule_future_date(2),
        "media_path": None,
    })
    _backdate_capsule(store, capsule["id"], minutes=60)

    store.ensure_profile("charlie", "charlie@example.com", "Charlie")
    store.ensure_profile("diana", "diana@example.com", "Diana")
    invite2 = store.create_pair_invite("charlie", "diana@example.com")
    store.redeem_pair_invite("diana", invite2["code"])

    with pytest.raises(HTTPException) as exc_info:
        store.unlock_future_capsule("charlie", capsule["id"])
    assert exc_info.value.status_code == 403


def test_future_capsule_rejects_media_path_outside_couple(store: InMemoryStore) -> None:
    bootstrap_couple(store)

    with pytest.raises(HTTPException) as exc_info:
        store.create_future_capsule("alice", {
            "title": "Bad media",
            "payload": "secret-message",
            "open_at": _capsule_future_date(1),
            "media_path": "capsules/other-couple/file.jpg",
        })
    assert exc_info.value.status_code == 400


def test_create_future_capsule_respects_partner_capsule_notification_preference(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    store.update_profile("bob", {"notify_capsules": False})

    store.create_future_capsule(
        "alice",
        {
            "title": "Quiet capsule",
            "payload": "payload",
            "open_at": _capsule_future_date(1),
            "media_path": None,
        },
    )
    assert store.notifications.get(couple_id, []) == []

    store.update_profile("bob", {"notify_capsules": True})
    store.create_future_capsule(
        "alice",
        {
            "title": "Visible capsule",
            "payload": "payload",
            "open_at": _capsule_future_date(1),
            "media_path": None,
        },
    )

    notifications = store.notifications.get(couple_id, [])
    assert len(notifications) == 1
    assert notifications[0]["recipient_profile_id"] == "bob"
    assert notifications[0]["type"] == "capsule"
    assert notifications[0]["title"] == "Yeni zaman kapsülü"


# ---------------------------------------------------------------------------
# 11.A Future Capsules — kontrat karar 2-3: open_at artık GÜN (date), tz→UTC +
#       "en erken yarın" min-date kuralı store katmanında uygulanır.
# ---------------------------------------------------------------------------

def _capsule_request_kwargs(open_at: date) -> dict:
    return {
        "title": "Test capsule",
        "payload": "secret-payload",
        "open_at": open_at,
        "media_path": None,
    }


def test_create_capsule_schema_accepts_date() -> None:
    """Kontrat: schema artık `date` kabul eder (datetime değil); min-date kuralı
    schema'da DEĞİL store'da. Geçmiş gün bile schema seviyesinde geçerlidir."""
    expected_date = _capsule_future_date(5)
    req = FutureCapsuleCreateRequest(**_capsule_request_kwargs(expected_date))
    assert req.open_at == expected_date
    assert req.payload == "secret-payload"
    assert isinstance(req.open_at, date)


def test_create_capsule_store_rejects_today_open_at(store: InMemoryStore) -> None:
    """Kontrat karar 3: bugün açılış reddedilir (en erken yarın)."""
    bootstrap_couple(store)
    with pytest.raises(HTTPException) as exc_info:
        store.create_future_capsule(
            "alice", _capsule_request_kwargs(date.today())
        )
    assert exc_info.value.status_code == 400


def test_create_capsule_store_rejects_past_open_at(store: InMemoryStore) -> None:
    """Kontrat karar 3: geçmiş gün de reddedilir."""
    bootstrap_couple(store)
    with pytest.raises(HTTPException) as exc_info:
        store.create_future_capsule(
            "alice", _capsule_request_kwargs(date.today() - timedelta(days=1))
        )
    assert exc_info.value.status_code == 400


def test_create_capsule_store_accepts_tomorrow(store: InMemoryStore) -> None:
    """Kontrat karar 3: yarın en erken kabul edilen gündür."""
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice", _capsule_request_kwargs(_capsule_future_date(1))
    )
    assert capsule["status"] == "locked"


def test_create_capsule_open_at_converted_to_creator_timezone_midnight(store: InMemoryStore) -> None:
    """Kontrat karar 2: seçilen günün oluşturanın tz'sindeki 00:00'ı UTC'ye çevrilir.

    Europe/Istanbul (UTC+3) için yerel 00:00 → bir önceki günün 21:00 UTC'sidir.
    """
    bootstrap_couple(store)
    open_date = _capsule_future_date(3)
    capsule = store.create_future_capsule(
        "alice", _capsule_request_kwargs(open_date)
    )
    expected = datetime.combine(
        open_date, time(0, 0), tzinfo=ZoneInfo("Europe/Istanbul")
    ).astimezone(timezone.utc)
    assert capsule["open_at"] == expected
    # +3 ofset → UTC günü bir önceki gün 21:00.
    assert capsule["open_at"].hour == 21
    assert capsule["open_at"].date() == open_date - timedelta(days=1)


# ---------------------------------------------------------------------------
# 11.B Future Capsules — C2 unlock idempotency
# ---------------------------------------------------------------------------

def test_unlock_capsule_already_opened_returns_existing_state(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Idempotent open",
            "payload": "once-opened-stays-opened",
            "open_at": _capsule_future_date(2),
            "media_path": None,
        },
    )
    _backdate_capsule(store, capsule["id"], minutes=60)
    first = store.unlock_future_capsule("alice", capsule["id"])
    first_opened_at = store.future_capsules[capsule["id"]].get("opened_at")
    assert first_opened_at is not None
    # DatabaseStore paritesi: açılmış kapsül "opened" durumunu korur.
    assert first["status"] == "opened"
    assert first["payload"] == "once-opened-stays-opened"

    second = store.unlock_future_capsule("alice", capsule["id"])
    second_opened_at = store.future_capsules[capsule["id"]].get("opened_at")
    assert second_opened_at == first_opened_at
    assert second["payload"] == first["payload"]
    assert second["status"] == first["status"]


# ---------------------------------------------------------------------------
# 11.C Future Capsules — C3 payload rename
# ---------------------------------------------------------------------------

def test_create_capsule_with_payload_field() -> None:
    future = date.today() + timedelta(days=2)
    req = FutureCapsuleCreateRequest(
        title="Rename check",
        payload="dürüst-isimli-payload",
        open_at=future,
        media_path=None,
    )
    assert req.payload == "dürüst-isimli-payload"
    assert not hasattr(req, "encrypted_payload")
    dumped = req.model_dump()
    assert "payload" in dumped
    assert "encrypted_payload" not in dumped


def test_create_capsule_store_uses_payload_key(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Store key check",
            "payload": "store-payload",
            "open_at": _capsule_future_date(1),
            "media_path": None,
        },
    )
    raw = store.future_capsules[capsule["id"]]
    assert raw["payload"] == "store-payload"
    assert "encrypted_payload" not in raw


# ---------------------------------------------------------------------------
# 11.D Future Capsules — Kontrat karar 1: partner masking (kilitliyken oluşturan
#      dışındaki üyeye title=None) + karar 5: creator-only mutation.
# ---------------------------------------------------------------------------

def _make_couple_capsule(store: InMemoryStore, *, days: int = 5) -> dict:
    """alice oluşturur; bob partner. Locked durumda kalır."""
    bootstrap_couple(store)
    return store.create_future_capsule(
        "alice",
        {
            "title": "Sürpriz başlık",
            "payload": "gizli sürpriz mesajı",
            "open_at": _capsule_future_date(days),
            "media_path": None,
        },
    )


def test_capsule_response_includes_created_by_profile_id(store: InMemoryStore) -> None:
    """Kontrat: yanıt `created_by_profile_id` döner (mobil 'ben mi oluşturdum?')."""
    capsule = _make_couple_capsule(store)
    assert capsule["created_by_profile_id"] == "alice"


def test_locked_capsule_title_masked_for_partner_in_list(store: InMemoryStore) -> None:
    """Kontrat karar 1 — Kilitli kapsülde partner (oluşturan değil) title=None görür."""
    _make_couple_capsule(store)
    # Oluşturan alice: title görünür.
    alice_view = store.list_future_capsules("alice")[0]
    assert alice_view["title"] == "Sürpriz başlık"
    assert alice_view["created_by_profile_id"] == "alice"
    # Partner bob: title None (sürpriz sızmaz).
    bob_view = store.list_future_capsules("bob")[0]
    assert bob_view["title"] is None
    assert bob_view["created_by_profile_id"] == "alice"
    assert bob_view["status"] == "locked"


def test_locked_capsule_title_visible_for_creator_after_available(store: InMemoryStore) -> None:
    """Kontrat karar 1 — Kapsül 'available' olunca partner de title'ı görür."""
    capsule = _make_couple_capsule(store)
    _backdate_capsule(store, capsule["id"], minutes=60)
    bob_view = store.list_future_capsules("bob")[0]
    assert bob_view["status"] == "available"
    assert bob_view["title"] == "Sürpriz başlık"


def test_partner_unlock_reveals_title_and_payload(store: InMemoryStore) -> None:
    """Kontrat karar 1 — Partner açabildiğinde (available) title + payload görür."""
    capsule = _make_couple_capsule(store)
    _backdate_capsule(store, capsule["id"], minutes=60)
    unlocked = store.unlock_future_capsule("bob", capsule["id"])
    assert unlocked["title"] == "Sürpriz başlık"
    assert unlocked["payload"] == "gizli sürpriz mesajı"
    assert unlocked["status"] == "opened"


def test_locked_capsule_payload_masked_for_creator_in_list(store: InMemoryStore) -> None:
    """Kontrat — payload kilitliyken oluşturana bile açığa çıkmaz (mevcut davranış korunur)."""
    _make_couple_capsule(store)
    alice_view = store.list_future_capsules("alice")[0]
    assert alice_view["payload"] is None


def test_partner_cannot_update_locked_capsule_403(store: InMemoryStore) -> None:
    """Kontrat karar 5 — Kilitli kapsülü yalnızca oluşturan düzenler; partner → 403."""
    capsule = _make_couple_capsule(store)
    with pytest.raises(HTTPException) as exc_info:
        store.update_future_capsule("bob", capsule["id"], {"title": "Partner değişikliği"})
    assert exc_info.value.status_code == 403
    assert "yalnızca oluşturan" in exc_info.value.detail


def test_partner_cannot_delete_locked_capsule_403(store: InMemoryStore) -> None:
    """Kontrat karar 5 — Kilitli kapsülü yalnızca oluşturan siler; partner → 403."""
    capsule = _make_couple_capsule(store)
    with pytest.raises(HTTPException) as exc_info:
        store.delete_future_capsule("bob", capsule["id"])
    assert exc_info.value.status_code == 403
    assert "yalnızca oluşturan" in exc_info.value.detail
    # Silinmemiş olmalı.
    assert capsule["id"] in store.future_capsules


def test_creator_can_update_and_delete_locked_capsule(store: InMemoryStore) -> None:
    """Kontrat karar 5 — Oluşturan kilitli kapsülünü düzenleyip silebilir."""
    capsule = _make_couple_capsule(store)
    updated = store.update_future_capsule("alice", capsule["id"], {"title": "Yeni başlık"})
    assert updated["title"] == "Yeni başlık"
    store.delete_future_capsule("alice", capsule["id"])
    assert capsule["id"] not in store.future_capsules


def test_available_capsule_partner_mutation_409_before_403(store: InMemoryStore) -> None:
    """Kontrat sırası — Açılmaya hazır kapsülde partner mutation 409 döner (403'ten önce);
    durum kontrolü oluşturan kontrolünden önce gelir."""
    capsule = _make_couple_capsule(store)
    _backdate_capsule(store, capsule["id"], minutes=60)
    with pytest.raises(HTTPException) as exc_info:
        store.update_future_capsule("bob", capsule["id"], {"title": "geç"})
    assert exc_info.value.status_code == 409


# ---------------------------------------------------------------------------
# 11.E Future Capsules — InMemoryStore ↔ DatabaseStore parite (_normalize_capsule
#      masking + _assert_capsule_locked_for_mutation sırası, ağ olmadan).
# ---------------------------------------------------------------------------

def _db_store():
    from app.core.config import Settings
    from app.services.db_store import DatabaseStore

    return DatabaseStore(Settings())


def _supabase_capsule_row(*, status: str = "locked", open_at: datetime | None = None) -> dict:
    """DatabaseStore satır şekli: open_at ISO string, encrypted_payload, created_by_profile_id."""
    if open_at is None:
        open_at = utcnow() + timedelta(days=5)
    return {
        "id": "cap-1",
        "couple_id": "couple-1",
        "created_by_profile_id": "alice",
        "title": "Sürpriz başlık",
        "encrypted_payload": "gizli sürpriz mesajı",
        "open_at": open_at.isoformat(),
        "media_path": None,
        "status": status,
        "created_at": utcnow().isoformat(),
    }


def test_supabase_normalize_capsule_masks_title_for_partner() -> None:
    """Parite — DatabaseStore._normalize_capsule kilitli kapsülde partnere title=None
    döner; created_by_profile_id ve InMemory ile aynı maskleme."""
    sb = _db_store()
    row = _supabase_capsule_row()
    creator_view = sb._normalize_capsule(row, viewer_id="alice", include_payload=False)
    partner_view = sb._normalize_capsule(row, viewer_id="bob", include_payload=False)
    assert creator_view["title"] == "Sürpriz başlık"
    assert creator_view["created_by_profile_id"] == "alice"
    assert partner_view["title"] is None
    assert partner_view["created_by_profile_id"] == "alice"
    # payload kilitliyken her iki tarafta da None.
    assert creator_view["payload"] is None
    assert partner_view["payload"] is None


def test_supabase_normalize_capsule_reveals_for_partner_when_available() -> None:
    """Parite — available olunca DatabaseStore da partnere title gösterir."""
    sb = _db_store()
    row = _supabase_capsule_row(open_at=utcnow() - timedelta(minutes=1))
    partner_view = sb._normalize_capsule(row, viewer_id="bob", include_payload=True)
    assert partner_view["status"] == "available"
    assert partner_view["title"] == "Sürpriz başlık"
    assert partner_view["payload"] == "gizli sürpriz mesajı"


def test_supabase_assert_mutation_409_before_403_parity() -> None:
    """Parite — DatabaseStore._assert_capsule_locked_for_mutation: açılmaya hazır
    kapsülde 409 (403'ten önce), kilitli ama partner ise 403."""
    sb = _db_store()
    available_row = _supabase_capsule_row(open_at=utcnow() - timedelta(minutes=1))
    with pytest.raises(HTTPException) as exc_409:
        sb._assert_capsule_locked_for_mutation(available_row, viewer_id="bob", action="update")
    assert exc_409.value.status_code == 409

    locked_row = _supabase_capsule_row()
    with pytest.raises(HTTPException) as exc_403:
        sb._assert_capsule_locked_for_mutation(locked_row, viewer_id="bob", action="update")
    assert exc_403.value.status_code == 403
    # Oluşturan için sorunsuz geçer.
    sb._assert_capsule_locked_for_mutation(locked_row, viewer_id="alice", action="update")


def test_inmemory_supabase_normalize_capsule_parity() -> None:
    """Parite — aynı mantıksal kapsül için InMemory ve Supabase view'ları (open_at
    formatı dışında) bit-bit aynı maskleme + alan setini döner."""
    sb = _db_store()
    store = InMemoryStore(
        profiles={}, devices={}, invites={}, couples={}, memories={},
        bucket_items={}, special_dates={}, future_capsules={}, notifications={},
    )
    open_at = utcnow() + timedelta(days=5)
    in_memory_capsule = {
        "id": "cap-1",
        "couple_id": "couple-1",
        "created_by": "alice",
        "title": "Sürpriz başlık",
        "payload": "gizli sürpriz mesajı",
        "open_at": open_at,
        "media_path": None,
        "status": "locked",
        "created_at": utcnow(),
    }
    sb_row = _supabase_capsule_row(open_at=open_at)

    for viewer in ("alice", "bob"):
        im_view = store._capsule_view(in_memory_capsule, viewer_id=viewer)
        sb_view = sb._normalize_capsule(sb_row, viewer_id=viewer, include_payload=False)
        assert im_view["title"] == sb_view["title"]
        assert im_view["status"] == sb_view["status"]
        assert im_view["created_by_profile_id"] == sb_view["created_by_profile_id"]
        assert im_view["payload"] == sb_view["payload"]
        assert set(im_view.keys()) == set(sb_view.keys())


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
    couple_id = store.get_active_couple_id("alice")
    store.create_nudge("alice")
    store.create_nudge("bob")
    store.create_nudge("alice")

    notifications = store.notifications.get(couple_id, [])
    assert len(notifications) == 3


# ---------------------------------------------------------------------------
# 13. Dashboard
# ---------------------------------------------------------------------------

def test_build_dashboard_with_counter_and_countdowns(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    # Store sayacı UTC tarihine göre hesaplar; lokal `date.today()` gece yarısı
    # civarında kayabilir, bu yüzden başlangıç UTC tarihinden türetilir.
    start = utcnow().date() - timedelta(days=365)
    store.update_couple("alice", {"relationship_start_date": start})

    # `special` kategorisi ileri tarihte planlanan tek seferlik etkinlik için kullanılır.
    store.create_special_date("alice", {
        "title": "Anniversary",
        "event_date": date.today() + timedelta(days=10),
        "category": "special",
    })
    store.create_special_date("alice", {
        "title": "Birthday",
        "event_date": date.today() + timedelta(days=5),
        "category": "special",
    })

    store.create_memory("alice", {"text": "Last memory text", "media": []})

    dashboard = store.build_dashboard("alice")

    assert dashboard["couple_id"] is not None
    counter = dashboard["relationship_counter"]
    assert counter is not None
    # Yeni kontrat: `total_days` toplam gün (eski `days`), `days` artık yıl/ay
    # çıkarıldıktan sonra kalan gün.
    assert counter.total_days == 365
    assert counter.hours >= 365 * 24
    assert (counter.years, counter.months, counter.days) == relationship_breakdown(
        start, utcnow().date()
    )
    assert 0 <= counter.months <= 11
    assert counter.days < 31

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


def test_build_dashboard_without_couple_returns_solo_preview(store: InMemoryStore) -> None:
    store.ensure_profile("loner", "loner@example.com", "Loner")
    store.create_memory("loner", {"text": "Prepared surprise", "media": []})

    dashboard = store.build_dashboard("loner")

    assert dashboard["couple_id"] is None
    assert dashboard["relationship_counter"] is None
    assert dashboard["next_countdowns"] == []
    assert dashboard["last_memory_preview"] == "Prepared surprise"
    assert dashboard["notifications"] == []


def test_build_dashboard_includes_notifications(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    # G1: ardışık nudge'lar rate-limit'e takılır; biri geçmişe çekilir.
    store.create_nudge("alice")
    store.notifications[couple_id][-1]["created_at"] = utcnow() - timedelta(minutes=10)
    store.create_nudge("bob")

    dashboard = store.build_dashboard("alice")
    assert len(dashboard["notifications"]) == 2


def test_build_dashboard_limits_notifications_to_5(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    # G1 rate-limit baypası: testin amacı dashboard cap'ini doğrulamak.
    for i in range(8):
        store.create_nudge("alice")
        store.notifications[couple_id][-1]["created_at"] = utcnow() - timedelta(minutes=10 + i)

    dashboard = store.build_dashboard("alice")
    assert len(dashboard["notifications"]) == 5


def test_build_dashboard_limits_countdowns_to_5(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    for i in range(8):
        store.create_special_date("alice", {
            "title": f"Event {i}",
            "event_date": date.today() + timedelta(days=i + 1),
            "category": "special",
        })

    dashboard = store.build_dashboard("alice")
    assert len(dashboard["next_countdowns"]) == 5


# ---------------------------------------------------------------------------
# 14. Bucket Status Transitions (state-machine invariants)
# ---------------------------------------------------------------------------

def _make_completed_bucket(store: InMemoryStore) -> dict:
    """Helper: create a couple, a bucket item, complete it with proof photo."""
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "Sunrise", "description": None})
    memory = store.create_memory("alice", {
        "text": "Proof",
        "media": [{"storage_path": f"memories/{couple_id}/proof.jpg", "media_type": "photo"}],
    })
    store.complete_bucket_item("alice", bucket["id"], memory["id"])
    return bucket


def test_complete_bucket_item_rejects_already_completed(store: InMemoryStore) -> None:
    bucket = _make_completed_bucket(store)
    couple_id = store.get_active_couple_id("alice")
    memory2 = store.create_memory("alice", {
        "text": "Other proof",
        "media": [{"storage_path": f"memories/{couple_id}/proof2.jpg", "media_type": "photo"}],
    })
    with pytest.raises(HTTPException) as exc_info:
        store.complete_bucket_item("alice", bucket["id"], memory2["id"])
    assert exc_info.value.status_code == 409
    assert "zaten tamamlandı" in exc_info.value.detail


def test_complete_bucket_item_rejects_archived(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "X", "description": None})
    store.archive_bucket_item("alice", bucket["id"])
    memory = store.create_memory("alice", {
        "text": "Proof",
        "media": [{"storage_path": f"memories/{couple_id}/proof.jpg", "media_type": "photo"}],
    })
    with pytest.raises(HTTPException) as exc_info:
        store.complete_bucket_item("alice", bucket["id"], memory["id"])
    assert exc_info.value.status_code == 409
    assert "Arşivlenmiş hedef tamamlanamaz" in exc_info.value.detail


def test_uncomplete_bucket_item_resets_state(store: InMemoryStore) -> None:
    bucket = _make_completed_bucket(store)
    result = store.uncomplete_bucket_item("alice", bucket["id"])
    assert result["status"] == "planned"
    assert result["proof_memory_id"] is None
    assert result["completed_at"] is None


def test_uncomplete_bucket_item_rejects_planned(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "X", "description": None})
    with pytest.raises(HTTPException) as exc_info:
        store.uncomplete_bucket_item("alice", bucket["id"])
    assert exc_info.value.status_code == 409
    assert "zaten planlı" in exc_info.value.detail


def test_uncomplete_bucket_item_rejects_archived(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "X", "description": None})
    store.archive_bucket_item("alice", bucket["id"])
    with pytest.raises(HTTPException) as exc_info:
        store.uncomplete_bucket_item("alice", bucket["id"])
    assert exc_info.value.status_code == 409
    assert "Arşivlenmiş hedef geri alınamaz" in exc_info.value.detail


def test_archive_bucket_item_rejects_completed(store: InMemoryStore) -> None:
    bucket = _make_completed_bucket(store)
    with pytest.raises(HTTPException) as exc_info:
        store.archive_bucket_item("alice", bucket["id"])
    assert exc_info.value.status_code == 409
    assert "Tamamlanmış hedef arşivlenemez" in exc_info.value.detail


def test_archive_bucket_item_rejects_already_archived(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "X", "description": None})
    store.archive_bucket_item("alice", bucket["id"])
    with pytest.raises(HTTPException) as exc_info:
        store.archive_bucket_item("alice", bucket["id"])
    assert exc_info.value.status_code == 409
    assert "zaten arşivde" in exc_info.value.detail


def test_unarchive_bucket_item_rejects_planned(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "X", "description": None})
    with pytest.raises(HTTPException) as exc_info:
        store.unarchive_bucket_item("alice", bucket["id"])
    assert exc_info.value.status_code == 409
    assert "zaten aktif" in exc_info.value.detail


def test_unarchive_bucket_item_rejects_completed(store: InMemoryStore) -> None:
    bucket = _make_completed_bucket(store)
    with pytest.raises(HTTPException) as exc_info:
        store.unarchive_bucket_item("alice", bucket["id"])
    assert exc_info.value.status_code == 409
    assert "Tamamlanmış hedef geri yüklenmez" in exc_info.value.detail


def test_archive_unarchive_round_trip(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "X", "description": None})
    archived = store.archive_bucket_item("alice", bucket["id"])
    assert archived["status"] == "archived"
    unarchived = store.unarchive_bucket_item("alice", bucket["id"])
    assert unarchived["status"] == "planned"


def test_complete_uncomplete_re_complete_round_trip(store: InMemoryStore) -> None:
    bucket = _make_completed_bucket(store)
    couple_id = store.get_active_couple_id("alice")
    # uncomplete
    store.uncomplete_bucket_item("alice", bucket["id"])
    # complete tekrar
    memory2 = store.create_memory("alice", {
        "text": "Second proof",
        "media": [{"storage_path": f"memories/{couple_id}/proof2.jpg", "media_type": "photo"}],
    })
    redone = store.complete_bucket_item("alice", bucket["id"], memory2["id"])
    assert redone["status"] == "completed"
    assert redone["proof_memory_id"] == memory2["id"]


def test_update_bucket_item_ignores_status_field(store: InMemoryStore) -> None:
    """Defansif: schema'yı bypass eden çağrılar 'status' anahtarını set etmemeli."""
    bootstrap_couple(store)
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "X", "description": None})
    # Direkt store seviyesinde status pas geçilse bile yok sayılmalı.
    updated = store.update_bucket_item("alice", bucket["id"], {"status": "completed", "title": "New title"})
    assert updated["status"] == "planned"
    assert updated["title"] == "New title"


# ---------------------------------------------------------------------------
# 15. Bucket Schema Validations (Pydantic)
# ---------------------------------------------------------------------------

def test_bucket_update_rejects_status_field() -> None:
    """extra='forbid' yüzünden status alanı 422 fırlatmalı."""
    with pytest.raises(ValidationError):
        BucketListItemUpdateRequest(status="completed")  # type: ignore[call-arg]


def test_bucket_create_rejects_whitespace_title() -> None:
    with pytest.raises(ValidationError):
        BucketListItemCreateRequest(type="place", title="   ")


def test_bucket_create_trims_title() -> None:
    req = BucketListItemCreateRequest(type="place", title="  Paris  ")
    assert req.title == "Paris"


def test_bucket_create_rejects_lat_without_lng() -> None:
    with pytest.raises(ValidationError):
        BucketListItemCreateRequest(type="place", title="X", latitude=41.0)


def test_bucket_update_rejects_lat_only_patch() -> None:
    with pytest.raises(ValidationError):
        BucketListItemUpdateRequest(latitude=41.0)


def test_bucket_update_allows_pair_with_none_lat_lng() -> None:
    # PATCH semantiği: ikisi de explicit None gönderilirse temizleme niyetidir → OK.
    req = BucketListItemUpdateRequest(latitude=None, longitude=None)
    assert req.latitude is None
    assert req.longitude is None


# ---------------------------------------------------------------------------
# 16. Issue 10 — Proof memory media deletion guard
# ---------------------------------------------------------------------------

def test_delete_memory_media_blocks_last_proof_photo(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "Sunrise", "description": None})
    memory = store.create_memory("alice", {
        "text": "Proof",
        "media": [{"storage_path": f"memories/{couple_id}/only.jpg", "media_type": "photo"}],
    })
    store.complete_bucket_item("alice", bucket["id"], memory["id"])

    # Sadece tek photo var; silinmesi reddedilmeli.
    photo_id = memory["media"][0]["id"]
    with pytest.raises(HTTPException) as exc_info:
        store.delete_memory_media("alice", memory["id"], photo_id)
    assert exc_info.value.status_code == 409
    assert "kanıtı" in exc_info.value.detail


def test_delete_memory_media_allows_when_other_photos_remain(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    bucket = store.create_bucket_item("alice", {"type": "activity", "title": "Sunrise", "description": None})
    memory = store.create_memory("alice", {
        "text": "Multi proof",
        "media": [
            {"storage_path": f"memories/{couple_id}/p1.jpg", "media_type": "photo"},
            {"storage_path": f"memories/{couple_id}/p2.jpg", "media_type": "photo"},
        ],
    })
    store.complete_bucket_item("alice", bucket["id"], memory["id"])

    # İki photo var; birini silmek serbest.
    first_photo_id = memory["media"][0]["id"]
    result = store.delete_memory_media("alice", memory["id"], first_photo_id)
    assert result["message"] == "Media deleted."


def test_delete_memory_media_allows_non_proof_memory(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    # Bu memory hiçbir bucket completion'a proof değil.
    memory = store.create_memory("alice", {
        "text": "Standalone",
        "media": [{"storage_path": f"memories/{couple_id}/only.jpg", "media_type": "photo"}],
    })
    photo_id = memory["media"][0]["id"]
    result = store.delete_memory_media("alice", memory["id"], photo_id)
    assert result["message"] == "Media deleted."


# ---------------------------------------------------------------------------
# 17. Couple Restore (D3 — arşivlenmiş bağlantıyı geri yükleme)
# ---------------------------------------------------------------------------

def test_restorable_couple_returns_none_when_never_paired(store: InMemoryStore) -> None:
    store.ensure_profile("alice", "alice@example.com", "Alice")
    result = store.get_restorable_couple("alice")
    assert result["restorable"] is False
    assert result["archived_couple_id"] is None
    assert result["partner"] is None
    assert result["reason"] == "no_archived_couple"


def test_restorable_couple_returns_eligibility_after_archive(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    archived_couple_id = store.get_active_couple_id("alice")
    store.update_couple("alice", {"status": "archived"})

    result = store.get_restorable_couple("alice")
    assert result["restorable"] is True
    assert result["archived_couple_id"] == archived_couple_id
    assert result["partner"]["id"] == "bob"
    assert result["archived_at"] is not None
    assert result["reason"] is None


def test_restorable_couple_blocked_when_partner_re_paired(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    archived_couple_id = store.get_active_couple_id("alice")
    store.update_couple("alice", {"status": "archived"})

    store.ensure_profile("carol", "carol@example.com", "Carol")
    invite = store.create_pair_invite("carol", "bob@example.com")
    store.redeem_pair_invite("bob", invite["code"])

    result = store.get_restorable_couple("alice")
    assert result["restorable"] is False
    assert result["archived_couple_id"] == archived_couple_id
    assert result["partner"]["id"] == "bob"
    assert result["reason"] == "partner_re_paired"


def test_restorable_couple_blocked_when_self_re_paired(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    archived_couple_id = store.get_active_couple_id("alice")
    store.update_couple("alice", {"status": "archived"})

    store.ensure_profile("dan", "dan@example.com", "Dan")
    invite = store.create_pair_invite("dan", "alice@example.com")
    store.redeem_pair_invite("alice", invite["code"])

    result = store.get_restorable_couple("alice")
    assert result["restorable"] is False
    assert result["archived_couple_id"] == archived_couple_id
    assert result["reason"] == "self_re_paired"


def test_restore_couple_success(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    archived_couple_id = store.get_active_couple_id("alice")
    store.update_couple("alice", {"status": "archived"})

    restored = store.restore_couple("alice")
    assert restored["id"] == archived_couple_id
    assert restored["status"] == "active"
    assert {m["id"] for m in restored["members"]} == {"alice", "bob"}

    memberships = store.couples[archived_couple_id]["memberships"]
    assert memberships["alice"]["left_at"] is None
    assert memberships["bob"]["left_at"] is None


def test_restore_couple_404_when_no_archived(store: InMemoryStore) -> None:
    store.ensure_profile("alice", "alice@example.com", "Alice")
    with pytest.raises(HTTPException) as exc_info:
        store.restore_couple("alice")
    assert exc_info.value.status_code == 404
    assert "Geri yüklenecek" in exc_info.value.detail


def test_restore_couple_409_when_partner_re_paired(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.update_couple("alice", {"status": "archived"})

    store.ensure_profile("carol", "carol@example.com", "Carol")
    invite = store.create_pair_invite("carol", "bob@example.com")
    store.redeem_pair_invite("bob", invite["code"])

    with pytest.raises(HTTPException) as exc_info:
        store.restore_couple("alice")
    assert exc_info.value.status_code == 409
    assert "Eski partnerin başka biriyle eşleşmiş" in exc_info.value.detail


def test_restore_couple_409_when_self_re_paired(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.update_couple("alice", {"status": "archived"})

    store.ensure_profile("dan", "dan@example.com", "Dan")
    invite = store.create_pair_invite("dan", "alice@example.com")
    store.redeem_pair_invite("alice", invite["code"])

    with pytest.raises(HTTPException) as exc_info:
        store.restore_couple("alice")
    assert exc_info.value.status_code == 409
    assert "Şu an başka biriyle eşleşmişsin" in exc_info.value.detail


def test_restore_couple_allowed_again_after_partner_re_archives(store: InMemoryStore) -> None:
    """Alice+Bob arşivli; Bob, Carol ile eşleşir; Bob o eşleşmeyi de arşivler.
    Şimdi Bob tekrar solo; Alice eski couple'ı geri yükleyebilmeli."""
    bootstrap_couple(store)
    store.update_couple("alice", {"status": "archived"})

    store.ensure_profile("carol", "carol@example.com", "Carol")
    invite = store.create_pair_invite("carol", "bob@example.com")
    store.redeem_pair_invite("bob", invite["code"])
    # Bob, carol ile arşivler:
    store.update_couple("bob", {"status": "archived"})

    # Bob şimdi solo; Alice'in en yeni archived couple'ı Alice+Bob (Bob'un en yeni
    # left_at'i carol couple'ından gelse de Alice'in left_at'i hâlâ Alice+Bob'ta).
    result = store.get_restorable_couple("alice")
    assert result["restorable"] is True
    restored = store.restore_couple("alice")
    assert restored["status"] == "active"
    assert {m["id"] for m in restored["members"]} == {"alice", "bob"}


def test_restore_couple_attaches_solo_memories(store: InMemoryStore) -> None:
    """Arşiv süresince her iki tarafın oluşturduğu solo anılar restore sonrası
    couple'a iliştirilmeli (redeem_pair_invite simetrisi)."""
    bootstrap_couple(store)
    archived_couple_id = store.get_active_couple_id("alice")
    store.update_couple("alice", {"status": "archived"})

    alice_memory = store.create_memory("alice", {"text": "Alice solo", "media": []})
    bob_memory = store.create_memory("bob", {"text": "Bob solo", "media": []})
    assert alice_memory["couple_id"] is None
    assert bob_memory["couple_id"] is None

    restored = store.restore_couple("alice")
    assert restored["id"] == archived_couple_id

    assert store.memories[alice_memory["id"]]["couple_id"] == archived_couple_id
    assert store.memories[bob_memory["id"]]["couple_id"] == archived_couple_id


@pytest.mark.parametrize("restoring_user", ["alice", "bob"])
def test_restore_keeps_pre_archive_private_history_and_attaches_only_archive_period(
    store: InMemoryStore, monkeypatch: pytest.MonkeyPatch, restoring_user: str
) -> None:
    clock = [datetime(2026, 1, 1, tzinfo=timezone.utc)]
    monkeypatch.setattr("app.services.store.utcnow", lambda: clock[0])
    bootstrap_profiles(store)
    private = {
        owner: store.create_memory(
            owner, {"text": f"{owner} private history", "happened_at": clock[0] + timedelta(days=30)}
        )
        for owner in ("alice", "bob")
    }
    clock[0] += timedelta(seconds=1)
    invite = store.create_pair_invite("alice", "bob@example.com", attach_existing_memories=False)
    couple_id = store.redeem_pair_invite("bob", invite["code"])["id"]
    clock[0] += timedelta(seconds=1)
    store.update_couple("alice", {"status": "archived"})
    # A creation at the archive boundary counts; the event date must not decide sharing.
    during = {
        owner: store.create_memory(
            owner, {"text": f"{owner} archive period", "happened_at": clock[0] - timedelta(days=30)}
        )
        for owner in ("alice", "bob")
    }
    clock[0] += timedelta(seconds=1)

    store.restore_couple(restoring_user)

    for owner, partner in (("alice", "bob"), ("bob", "alice")):
        assert store.get_memory(owner, private[owner]["id"])["couple_id"] is None
        with pytest.raises(HTTPException) as exc_info:
            store.get_memory(partner, private[owner]["id"])
        assert exc_info.value.status_code == 403
        assert store.get_memory(partner, during[owner]["id"])["couple_id"] == couple_id
        assert private[owner]["id"] not in {row["id"] for row in store.list_memories(partner, 20, 0)}


def test_restore_couple_does_not_touch_other_users_memories(store: InMemoryStore) -> None:
    """Restore yalnızca couple üyelerinin solo anılarını taşımalı; bağlantısız
    üçüncü kullanıcıların anıları etkilenmemeli."""
    bootstrap_couple(store)
    store.update_couple("alice", {"status": "archived"})

    store.ensure_profile("carol", "carol@example.com", "Carol")
    carol_memory = store.create_memory("carol", {"text": "Carol solo", "media": []})
    assert carol_memory["couple_id"] is None

    store.restore_couple("alice")

    assert store.memories[carol_memory["id"]]["couple_id"] is None


# ---------------------------------------------------------------------------
# 18. Memory Delete Author-Only (A1)
# ---------------------------------------------------------------------------

def test_delete_memory_by_partner_forbidden(store: InMemoryStore) -> None:
    """A1 — Couple üyesi de olsa, yalnızca yazar silebilir (RLS migration 06 simetrisi)."""
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Alice'in anısı", "media": []})

    with pytest.raises(HTTPException) as exc_info:
        store.delete_memory("bob", memory["id"])
    assert exc_info.value.status_code == 403
    assert "sadece oluşturan kişi" in exc_info.value.detail
    # Anı silinmemiş olmalı.
    assert memory["id"] in store.memories


def test_delete_memory_by_author_succeeds(store: InMemoryStore) -> None:
    """A1 — Yazar kendi anısını silebilmeli."""
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Alice silecek", "media": []})

    result = store.delete_memory("alice", memory["id"])
    assert result is True
    assert memory["id"] not in store.memories


# ---------------------------------------------------------------------------
# 19. Memory happened_at validation (A2)
# ---------------------------------------------------------------------------

def test_create_memory_with_future_happened_at_rejected() -> None:
    """A2 — happened_at 1 gün ileride → Pydantic ValidationError."""
    with pytest.raises(ValidationError):
        MemoryCreateRequest(
            text="Future",
            happened_at=datetime.now(timezone.utc) + timedelta(days=1),
        )


def test_create_memory_with_past_happened_at_accepted() -> None:
    """A2 — happened_at 1 yıl önce → kabul."""
    past = datetime.now(timezone.utc) - timedelta(days=365)
    req = MemoryCreateRequest(text="Past", happened_at=past)
    assert req.happened_at == past


def test_create_memory_with_no_happened_at_defaults_to_now(store: InMemoryStore) -> None:
    """A2 — happened_at gönderilmezse backend utcnow() ile doldurmalı."""
    bootstrap_couple(store)
    before = utcnow()
    memory = store.create_memory("alice", {"text": "No date", "media": []})
    after = utcnow()
    assert memory["happened_at"] is not None
    assert before <= memory["happened_at"] <= after


def test_create_memory_clock_skew_tolerance() -> None:
    """A2 — happened_at 2 dakika ileride → 5dk tolerans penceresinde kabul."""
    near_future = datetime.now(timezone.utc) + timedelta(minutes=2)
    req = MemoryCreateRequest(text="Skew", happened_at=near_future)
    assert req.happened_at == near_future


# ---------------------------------------------------------------------------
# 20. Memory Update (A4)
# ---------------------------------------------------------------------------

def test_update_memory_by_author_succeeds(store: InMemoryStore) -> None:
    """A4 — Yazar text alanını güncelleyebilir."""
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "İlk", "media": []})

    updated = store.update_memory("alice", memory["id"], {"text": "Düzeltildi"})
    assert updated["text"] == "Düzeltildi"
    assert updated["id"] == memory["id"]


def test_update_memory_by_partner_forbidden(store: InMemoryStore) -> None:
    """A4 — Couple partneri olsa bile yazar olmayan düzenleyemez."""
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Alice'in", "media": []})

    with pytest.raises(HTTPException) as exc_info:
        store.update_memory("bob", memory["id"], {"text": "Hack"})
    assert exc_info.value.status_code == 403
    assert "sadece oluşturan kişi" in exc_info.value.detail
    # Orijinal text korunmalı.
    assert store.memories[memory["id"]]["text"] == "Alice'in"


def test_update_memory_with_extra_field_rejected() -> None:
    """A4 — extra='forbid'; bilinmeyen alanlar Pydantic 422 vermeli."""
    with pytest.raises(ValidationError):
        MemoryUpdateRequest(status="deleted")  # type: ignore[call-arg]


def test_update_memory_rejects_future_happened_at() -> None:
    """A4 — PATCH ile gelecek tarih reddedilmeli."""
    with pytest.raises(ValidationError):
        MemoryUpdateRequest(
            happened_at=datetime.now(timezone.utc) + timedelta(days=2),
        )


def test_update_memory_empty_text_normalized_to_none(store: InMemoryStore) -> None:
    """A4 — Sadece boşluk içeren text None'a normalize edilmeli ve store'a None
    olarak yazılmalı (önceden silent drop nedeniyle uygulanmıyordu)."""
    req = MemoryUpdateRequest(text="   ")
    assert req.text is None

    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Dolu", "media": []})
    updated = store.update_memory(
        "alice", memory["id"], req.model_dump(exclude_unset=True)
    )
    assert updated["text"] is None


def test_update_memory_lat_without_lng_rejected() -> None:
    """A4 — bucket-list ile simetri: lat tek başına gönderilemez."""
    with pytest.raises(ValidationError):
        MemoryUpdateRequest(latitude=41.0)


def test_update_memory_persists_happened_at_change(store: InMemoryStore) -> None:
    """A4 — happened_at güncellemesi store'a yazılmalı."""
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Tarih hatası", "media": []})
    new_date = datetime.now(timezone.utc) - timedelta(days=30)

    updated = store.update_memory("alice", memory["id"], {"happened_at": new_date})
    assert updated["happened_at"] == new_date


def test_update_memory_can_clear_text_via_explicit_null(store: InMemoryStore) -> None:
    """A4 — Explicit null ile text alanı temizlenebilmeli."""
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Önce dolu", "media": []})

    updated = store.update_memory("alice", memory["id"], {"text": None})
    assert updated["text"] is None
    assert store.memories[memory["id"]]["text"] is None


def test_update_memory_can_clear_location_via_explicit_nulls(store: InMemoryStore) -> None:
    """A4 — Explicit null ile konum (lat/lng) temizlenebilmeli."""
    bootstrap_couple(store)
    memory = store.create_memory(
        "alice",
        {"text": "Konumlu", "media": [], "latitude": 41.0, "longitude": 29.0},
    )

    updated = store.update_memory(
        "alice", memory["id"], {"latitude": None, "longitude": None}
    )
    assert updated["latitude"] is None
    assert updated["longitude"] is None


def test_update_memory_returns_404_for_non_existent_id(store: InMemoryStore) -> None:
    """A4 — Var olmayan memory ID için 404 dönmeli."""
    bootstrap_couple(store)

    with pytest.raises(HTTPException) as exc_info:
        store.update_memory(
            "alice", "00000000-0000-0000-0000-000000000000", {"text": "Yeni"}
        )
    assert exc_info.value.status_code == 404
    assert exc_info.value.detail == "Anı bulunamadı."


def test_update_memory_returns_404_for_cross_couple_memory(store: InMemoryStore) -> None:
    """A4 — Başka couple'a ait anı için 404 dönmeli (varlık sızması olmamalı)."""
    bootstrap_couple(store)
    alice_memory = store.create_memory("alice", {"text": "Alice/Bob anısı", "media": []})

    # Carol/Dave çiftini kur ve Carol Alice'in anısını güncellemeyi denesin.
    store.ensure_profile("carol", "carol@example.com", "Carol")
    store.ensure_profile("dave", "dave@example.com", "Dave")
    invite = store.create_pair_invite("carol", "dave@example.com")
    store.redeem_pair_invite("dave", invite["code"])

    with pytest.raises(HTTPException) as exc_info:
        store.update_memory("carol", alice_memory["id"], {"text": "Hack"})
    assert exc_info.value.status_code == 404
    assert exc_info.value.detail == "Anı bulunamadı."


def test_update_memory_returns_403_for_within_couple_non_author(
    store: InMemoryStore,
) -> None:
    """A4 — Couple içinde yazar olmayan üye için 403 (varlık sızması yok, partner
    zaten couple'da olduğunu biliyor)."""
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Alice'in", "media": []})

    with pytest.raises(HTTPException) as exc_info:
        store.update_memory("bob", memory["id"], {"text": "Hack"})
    assert exc_info.value.status_code == 403
    assert exc_info.value.detail == "Bu anıyı sadece oluşturan kişi düzenleyebilir."


# ---------------------------------------------------------------------------
# 21. Phase 2 validation — happened_at min bound (B-004)
# ---------------------------------------------------------------------------

def test_create_memory_rejects_happened_at_before_1900() -> None:
    """B-004 — 1900 öncesi happened_at sanity check ile reddedilir."""
    with pytest.raises(ValidationError):
        MemoryCreateRequest(
            text="Çok eski",
            happened_at=datetime(1899, 12, 31, tzinfo=timezone.utc),
        )


def test_create_memory_accepts_happened_at_at_1900() -> None:
    """B-004 — 1900-01-01 sınır değeri kabul edilir."""
    req = MemoryCreateRequest(
        text="Sınır",
        happened_at=datetime(1900, 1, 1, tzinfo=timezone.utc),
    )
    assert req.happened_at == datetime(1900, 1, 1, tzinfo=timezone.utc)


# ---------------------------------------------------------------------------
# 22. Phase 2 validation — bucket target_date geçmişte olamaz (B-006)
# ---------------------------------------------------------------------------

def test_bucket_create_rejects_past_target_date() -> None:
    """B-006 — Geçmiş target_date mantıksız; Pydantic reddetmeli."""
    with pytest.raises(ValidationError):
        BucketListItemCreateRequest(
            type="place",
            title="Geçmiş hedef",
            target_date=date.today() - timedelta(days=1),
        )


def test_bucket_create_accepts_today_target_date() -> None:
    """B-006 — Bugün target_date olarak verilebilir."""
    req = BucketListItemCreateRequest(
        type="place",
        title="Bugün",
        target_date=date.today(),
    )
    assert req.target_date == date.today()


def test_bucket_update_rejects_past_target_date() -> None:
    """B-006 — PATCH ile geçmiş target_date set edilemez."""
    with pytest.raises(ValidationError):
        BucketListItemUpdateRequest(target_date=date.today() - timedelta(days=5))


# ---------------------------------------------------------------------------
# 23. Kontrat karar 2-3 — capsule open_at: tz→UTC dönüşüm + "en erken yarın"
#     min-date (eski "en az 1 saat" schema kuralı kaldırıldı, store'a taşındı).
# ---------------------------------------------------------------------------

def test_capsule_open_at_helper_converts_utc_offset_timezone() -> None:
    """Kontrat karar 2: New York (UTC-4/-5) için yerel 00:00 → aynı günün
    sabah UTC'sidir (pozitif ofset). tz sınırını helper seviyesinde doğrular."""
    from app.services.store import capsule_open_at_utc

    open_date = date(2026, 7, 1)
    result = capsule_open_at_utc(open_date, "America/New_York")
    expected = datetime.combine(
        open_date, time(0, 0), tzinfo=ZoneInfo("America/New_York")
    ).astimezone(timezone.utc)
    assert result == expected
    # New York yaz saati UTC-4 → 00:00 yerel = 04:00 UTC (aynı gün).
    assert result.date() == open_date
    assert result.hour == 4


def test_capsule_min_open_date_is_tomorrow_in_creator_timezone() -> None:
    """Kontrat karar 3: min açılış günü oluşturanın tz'sinde yarın."""
    from app.services.store import capsule_min_open_date

    tz = "Europe/Istanbul"
    expected = datetime.now(ZoneInfo(tz)).date() + timedelta(days=1)
    assert capsule_min_open_date(tz) == expected


def test_capsule_open_at_helper_falls_back_to_istanbul_for_invalid_tz() -> None:
    """Kontrat: geçersiz/boş tz → Europe/Istanbul fallback."""
    from app.services.store import capsule_open_at_utc

    open_date = date(2026, 7, 1)
    fallback = capsule_open_at_utc(open_date, "Not/AZone")
    istanbul = capsule_open_at_utc(open_date, "Europe/Istanbul")
    assert fallback == istanbul


# ---------------------------------------------------------------------------
# 24. Phase 2 validation — relationship_start_date gelecekte olamaz (B-005)
# ---------------------------------------------------------------------------

def test_couple_update_rejects_future_relationship_start_date() -> None:
    """B-005 — Gelecek tarihte ilişki başlamış olamaz."""
    with pytest.raises(ValidationError):
        CoupleUpdateRequest(relationship_start_date=date.today() + timedelta(days=1))


def test_couple_update_accepts_today_relationship_start_date() -> None:
    """B-005 — Bugün set edilebilir."""
    req = CoupleUpdateRequest(relationship_start_date=date.today())
    assert req.relationship_start_date == date.today()


# ---------------------------------------------------------------------------
# 25. Phase 2 — invite code format (S-005)
# ---------------------------------------------------------------------------

def test_invite_code_generator_produces_10_char_alphanumeric() -> None:
    """S-005 — Üretici 10 karakter, A-Z + 0-9."""
    import re

    code = generate_invite_code()
    assert len(code) == 10
    assert re.match(r"^[A-Z0-9]{10}$", code)


def test_invite_code_redeem_request_rejects_6_char_legacy() -> None:
    """S-005 — Eski 6 karakter format artık kabul edilmez."""
    with pytest.raises(ValidationError):
        PairInviteRedeemRequest(code="ABC123")


def test_invite_code_redeem_request_rejects_lowercase() -> None:
    """S-005 — lowercase kabul edilmez (consistency)."""
    with pytest.raises(ValidationError):
        PairInviteRedeemRequest(code="abc1234567")


def test_invite_code_redeem_request_accepts_10_char_upper_alphanumeric() -> None:
    """S-005 — 10 karakter [A-Z0-9]+ kabul edilir."""
    req = PairInviteRedeemRequest(code="A1B2C3D4E5")
    assert req.code == "A1B2C3D4E5"


def test_store_create_pair_invite_uses_10_char_code(store: InMemoryStore) -> None:
    """S-005 — InMemoryStore yeni kodu da 10 char alphanumeric uppercase üretir."""
    import re

    bootstrap_profiles(store)
    invite = store.create_pair_invite("alice", "bob@example.com")
    assert re.match(r"^[A-Z0-9]{10}$", invite["code"])


# ---------------------------------------------------------------------------
# 26. Phase 2 — self-invite engeli (B-008)
# ---------------------------------------------------------------------------

def test_create_pair_invite_rejects_own_email(store: InMemoryStore) -> None:
    """B-008 — Kendi e-postanı invitee_email olarak veremezsin."""
    bootstrap_profiles(store)
    with pytest.raises(HTTPException) as exc_info:
        store.create_pair_invite("alice", "alice@example.com")
    assert exc_info.value.status_code == 400
    assert "Kendinize" in exc_info.value.detail


def test_create_pair_invite_rejects_case_variant_own_email(store: InMemoryStore) -> None:
    """B-008 — E-mail büyük/küçük harf farkıyla yazılsa da self-invite engellenir."""
    bootstrap_profiles(store)
    with pytest.raises(HTTPException) as exc_info:
        store.create_pair_invite("alice", "Alice@Example.COM")
    assert exc_info.value.status_code == 400


# ---------------------------------------------------------------------------
# 27. Phase 2 — idempotent invite, opt-in attach (B-010, B-021)
# ---------------------------------------------------------------------------

def test_create_pair_invite_is_idempotent_within_ttl(store: InMemoryStore) -> None:
    """B-010 — İkinci create_pair_invite çağrısı yeni davet üretmez, mevcudu döner."""
    bootstrap_profiles(store)
    first = store.create_pair_invite("alice", "bob@example.com")
    second = store.create_pair_invite("alice", "bob@example.com")
    assert first["id"] == second["id"]
    assert first["code"] == second["code"]


def test_create_pair_invite_persists_attach_flag(store: InMemoryStore) -> None:
    """B-021 — attach_existing_memories davet kaydında saklanır."""
    bootstrap_profiles(store)
    invite = store.create_pair_invite(
        "alice", "bob@example.com", attach_existing_memories=True
    )
    assert invite["attach_existing_memories"] is True


def test_redeem_default_does_not_attach_solo_memories(store: InMemoryStore) -> None:
    """B-021 — attach_existing_memories=False (varsayılan) → solo anılar
    couple'a TAŞINMAZ; davet sahibinin anıları kişisel kalır."""
    bootstrap_profiles(store)
    memory = store.create_memory("alice", {"text": "Solo gizli", "media": []})
    assert memory["couple_id"] is None

    invite = store.create_pair_invite("alice", "bob@example.com")
    store.redeem_pair_invite("bob", invite["code"])

    # Memory hâlâ couple_id=None — kişisel kaldı.
    assert store.memories[memory["id"]]["couple_id"] is None


def test_redeem_attaches_solo_memories_when_opt_in(store: InMemoryStore) -> None:
    """B-021 — attach_existing_memories=True ise solo anılar couple'a aktarılır."""
    bootstrap_profiles(store)
    memory = store.create_memory("alice", {"text": "Aktarılacak", "media": []})
    assert memory["couple_id"] is None

    invite = store.create_pair_invite(
        "alice", "bob@example.com", attach_existing_memories=True
    )
    couple = store.redeem_pair_invite("bob", invite["code"])

    assert store.memories[memory["id"]]["couple_id"] == couple["id"]


# ---------------------------------------------------------------------------
# 28. Phase 2 — redeem hata sözleşmesi (S-005: enumeration oracle koruması)
# ---------------------------------------------------------------------------

def test_redeem_used_code_returns_generic_400(store: InMemoryStore) -> None:
    """S-005 — kullanılmış kod → 400 generic mesaj (eski 409 davranışı
    enumeration oracle koruması için 400'e maskelendi)."""
    bootstrap_profiles(store)
    store.ensure_profile("carol", "carol@example.com", "Carol")
    invite = store.create_pair_invite("alice", "bob@example.com")
    store.redeem_pair_invite("bob", invite["code"])

    with pytest.raises(HTTPException) as exc_info:
        store.redeem_pair_invite("carol", invite["code"])
    assert exc_info.value.status_code == 400
    assert "Geçersiz veya süresi dolmuş" in exc_info.value.detail


# ---------------------------------------------------------------------------
# 29. Phase 2 — capsule payload schema rename (S-011)
# ---------------------------------------------------------------------------

def test_capsule_response_uses_payload_not_unlocked_payload(store: InMemoryStore) -> None:
    """S-011 — _capsule_view artık 'payload' anahtarıyla döner; 'unlocked_payload' yok."""
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Rename",
            "payload": "icerik",
            "open_at": _capsule_future_date(2),
            "media_path": None,
        },
    )
    _backdate_capsule(store, capsule["id"], minutes=60)
    # list'te kilitlenmiş ya da açılmamış payload None
    capsules = store.list_future_capsules("alice")
    target = next(c for c in capsules if c["id"] == capsule["id"])
    assert "payload" in target
    assert "unlocked_payload" not in target

    unlocked = store.unlock_future_capsule("alice", capsule["id"])
    assert unlocked["payload"] == "icerik"
    assert "unlocked_payload" not in unlocked


# ---------------------------------------------------------------------------
# 30. Phase 3 — D-007: PublicCoupleMember privacy projection
# ---------------------------------------------------------------------------

EXPECTED_PUBLIC_MEMBER_KEYS = {"id", "full_name", "avatar_url", "timezone", "joined_at"}


def test_get_couple_member_projection_strips_private_fields(store: InMemoryStore) -> None:
    """D-007 — `CoupleResponse.members` partner email/notify_* sızdırmamalı.

    Whitelist assertion: sadece izin verilen 5 alan olmalı. Gelecekte
    profile schema'sına yeni hassas alan eklenirse bu test otomatik yakalar.
    """
    bootstrap_couple(store)
    couple = store.get_couple("alice")

    assert len(couple["members"]) == 2
    member_ids = {member["id"] for member in couple["members"]}
    assert member_ids == {"alice", "bob"}
    for member in couple["members"]:
        assert set(member.keys()) == EXPECTED_PUBLIC_MEMBER_KEYS, (
            f"PublicCoupleMember alan listesi sapma: "
            f"sızan {set(member.keys()) - EXPECTED_PUBLIC_MEMBER_KEYS}, "
            f"eksik {EXPECTED_PUBLIC_MEMBER_KEYS - set(member.keys())}"
        )


def test_get_couple_member_joined_at_matches_couple_creation(store: InMemoryStore) -> None:
    """D-007 — joined_at couple yaratım anına eşit (redeem akışı)."""
    bootstrap_couple(store)
    couple = store.get_couple("alice")
    couple_id = couple["id"]
    couple_created_at = store.couples[couple_id]["created_at"]
    for member in couple["members"]:
        assert member["joined_at"] == couple_created_at


def test_restorable_partner_projection_strips_private_fields(store: InMemoryStore) -> None:
    """D-007 — `RestorableCoupleResponse.partner` da PublicCoupleMember projeksiyonu.

    Whitelist assertion: partner dict'i tam olarak EXPECTED_PUBLIC_MEMBER_KEYS
    alanlarını içermeli. Gelecekte yeni hassas alan eklenirse bu test yakalar.
    """
    bootstrap_couple(store)
    store.update_couple("alice", {"status": "archived"})
    result = store.get_restorable_couple("alice")

    assert result["restorable"] is True
    partner = result["partner"]
    assert partner is not None
    assert partner["id"] == "bob"
    assert partner["full_name"] == "Bob"
    assert set(partner.keys()) == EXPECTED_PUBLIC_MEMBER_KEYS, (
        f"RestorableCoupleResponse.partner alan listesi sapma: "
        f"sızan {set(partner.keys()) - EXPECTED_PUBLIC_MEMBER_KEYS}, "
        f"eksik {EXPECTED_PUBLIC_MEMBER_KEYS - set(partner.keys())}"
    )


def test_public_member_view_helper_returns_none_for_none_profile() -> None:
    """D-007 — Yardımcı fonksiyon None profil için None dönmeli (idempotent)."""
    from app.services.store import public_member_view

    assert public_member_view(None) is None
    assert public_member_view(None, joined_at=datetime.now(timezone.utc)) is None


# ---------------------------------------------------------------------------
# 31. Phase 3 — S-008: device token hijack protection
# ---------------------------------------------------------------------------

def test_register_device_rejects_token_owned_by_another_user(store: InMemoryStore) -> None:
    """S-008 — Bob'un token'ını Carol kendi hesabına bağlayamamalı (409)."""
    bootstrap_profiles(store)
    store.ensure_profile("carol", "carol@example.com", "Carol")

    token = "ExponentPushToken[shared-token-xyz]"
    bob_device = store.register_device(
        "bob",
        {"token": token, "platform": "ios", "app_version": "1.0.0"},
    )
    assert bob_device["token"] == token

    with pytest.raises(HTTPException) as exc_info:
        store.register_device(
            "carol",
            {"token": token, "platform": "android", "app_version": "1.0.0"},
        )
    assert exc_info.value.status_code == 409
    assert "başka bir hesaba bağlı" in exc_info.value.detail

    # Bob'un token sahipliği değişmemiş olmalı.
    assert token in store.get_user_push_tokens("bob")
    assert store.get_user_push_tokens("carol") == []


def test_register_device_same_user_same_token_refreshes_metadata(
    store: InMemoryStore,
) -> None:
    """S-008 — Aynı kullanıcının aynı token'ı yeniden kaydetmesi serbest (meta refresh)."""
    bootstrap_profiles(store)
    token = "ExponentPushToken[same-user-token]"
    first = store.register_device(
        "alice", {"token": token, "platform": "ios", "app_version": "1.0.0"}
    )
    second = store.register_device(
        "alice", {"token": token, "platform": "ios", "app_version": "2.0.0"}
    )
    # Aynı kullanıcı için duplicate engellenir; meta güncellenir.
    tokens = store.get_user_push_tokens("alice")
    assert tokens.count(token) == 1
    assert second["app_version"] == "2.0.0"
    assert first["token"] == second["token"]


def test_register_device_after_unregister_allows_new_owner(store: InMemoryStore) -> None:
    """S-008 — Eski sahip unregister yaparsa yeni kullanıcı aynı token'ı alabilir."""
    bootstrap_profiles(store)
    store.ensure_profile("carol", "carol@example.com", "Carol")
    token = "ExponentPushToken[transferable-token]"

    store.register_device("bob", {"token": token, "platform": "ios"})
    store.unregister_device("bob", token)

    # Bob token'ı bıraktı; Carol şimdi alabilmeli.
    carol_device = store.register_device(
        "carol", {"token": token, "platform": "android"}
    )
    assert carol_device["token"] == token
    assert token in store.get_user_push_tokens("carol")
    assert token not in store.get_user_push_tokens("bob")


# ---------------------------------------------------------------------------
# 32. Phase 3 — S-009: signed URL TTL düşürüldü (3600 → 300)
# ---------------------------------------------------------------------------

def test_supabase_signed_url_default_ttl_is_300_seconds() -> None:
    """S-009 — `_create_signed_url` varsayılan `expires_in` 300 saniye (5 dk)
    olmalı. Couple archive sonrası ex-partner'ın cached URL'leri hızla expire eder.
    Storage object rename Faz 4'e bırakıldığı için TTL düşürme tek koruma."""
    import inspect

    from app.services.db_store import DatabaseStore

    sig = inspect.signature(DatabaseStore._create_signed_url)
    assert sig.parameters["expires_in"].default == 300


# ---------------------------------------------------------------------------
# 33. Paket 5a regression — F1 timezone IANA validator
# ---------------------------------------------------------------------------

def test_profile_update_rejects_invalid_timezone() -> None:
    """F1 — IANA tzdb whitelist'ine uymayan timezone Pydantic katmanında reddedilir.
    None ve geçerli IANA değeri kabul edilir."""
    with pytest.raises(ValidationError) as exc_info:
        ProfileUpdateRequest(timezone="Mars/Olympus_Mons")
    assert "Geçersiz zaman dilimi" in str(exc_info.value)

    ok = ProfileUpdateRequest(timezone="Europe/Istanbul")
    assert ok.timezone == "Europe/Istanbul"

    none_ok = ProfileUpdateRequest(timezone=None)
    assert none_ok.timezone is None


# ---------------------------------------------------------------------------
# 34. Paket 5a regression — F2 store-level profile whitelist
# ---------------------------------------------------------------------------

def test_update_profile_drops_disallowed_keys(store: InMemoryStore) -> None:
    """F2 — Pydantic'i bypass eden çağrılar (test/BackgroundTask) email,
    created_at gibi sistem alanlarını yazamasın. Whitelist defansif ikinci katman."""
    bootstrap_profiles(store)
    original_email = store.profiles["alice"]["email"]
    original_created_at = store.profiles["alice"]["created_at"]

    fabricated_created_at = datetime(2000, 1, 1, tzinfo=timezone.utc)
    updated = store.update_profile(
        "alice",
        {
            "full_name": "Yeni Ad",
            "email": "evil@x.com",
            "created_at": fabricated_created_at,
        },
    )

    assert updated["full_name"] == "Yeni Ad"
    assert updated["email"] == original_email
    assert updated["email"] != "evil@x.com"
    assert store.profiles["alice"]["created_at"] == original_created_at


# ---------------------------------------------------------------------------
# 35. Paket 5a regression — F3 cross-user device isolation
# ---------------------------------------------------------------------------

def test_unregister_device_rejects_other_users_token(store: InMemoryStore) -> None:
    """F3 — unregister_device yalnızca çağıran kullanıcının token'larını silmeli.
    Başka kullanıcının token'ı için çağrı no-op olmalı."""
    bootstrap_profiles(store)
    token = "ExponentPushToken[isolation-test]"
    store.register_device(
        "alice",
        {"token": token, "platform": "ios", "app_version": "1.0.0"},
    )
    assert token in store.get_user_push_tokens("alice")

    # Bob aynı token ile unregister çağırırsa Alice'in token'ı silinmemeli.
    store.unregister_device("bob", token)

    assert token in store.get_user_push_tokens("alice")
    alice_tokens = [entry["token"] for entry in store.devices["alice"]]
    assert token in alice_tokens


# ---------------------------------------------------------------------------
# 36. Paket 5a regression — G1 nudge dakika bazlı rate limit
# ---------------------------------------------------------------------------

def test_nudge_rate_limit_blocks_after_5_per_sender_per_minute(
    store: InMemoryStore,
) -> None:
    """G1 — Kişi başına dakikada 5 think_of_you serbest, 6.'sı 429."""
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")

    for _ in range(5):
        nudge = store.create_nudge("alice")
        assert nudge["type"] == "think_of_you"

    with pytest.raises(HTTPException) as exc_info:
        store.create_nudge("alice")
    assert exc_info.value.status_code == 429
    assert "Çok sık dürtüyorsun" in exc_info.value.detail

    # Alice'in kayıtlarını 2 dakika önceye çek → dakika penceresinden çıkar.
    for notification in store.notifications[couple_id]:
        notification["created_at"] = utcnow() - timedelta(minutes=2)

    next_nudge = store.create_nudge("alice")
    assert next_nudge["type"] == "think_of_you"


def test_nudge_rate_limit_blocks_after_10_per_couple_per_minute(
    store: InMemoryStore,
) -> None:
    """G1 — Çift toplamında dakikada 10 think_of_you serbest, 11.'si 429."""
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    now = utcnow()
    notifications = store.notifications.setdefault(couple_id, [])
    for i in range(10):
        notifications.append(
            {
                "id": f"n-{i}",
                "type": "think_of_you",
                "recipient_profile_id": "bob" if i % 2 == 0 else "alice",
                "sender_profile_id": "alice" if i % 2 == 0 else "bob",
                "created_at": now,
            }
        )

    with pytest.raises(HTTPException) as exc_info:
        store.create_nudge("alice")
    assert exc_info.value.status_code == 429
    assert "Çok sık dürtüyorsun" in exc_info.value.detail


# ---------------------------------------------------------------------------
# 37. Paket 5a regression — D5 redeem brute-force rate limit
# ---------------------------------------------------------------------------

def test_redeem_invite_rate_limit_blocks_after_10_attempts(store: InMemoryStore) -> None:
    """D5 — Kullanıcı başına saatte 10 redeem denemesinden sonra 11.'inci 429.
    S-005 enumeration mask'i (400 generic) ile birlikte brute-force pratik dışı."""
    bootstrap_profiles(store)
    store.ensure_profile("eve", "eve@example.com", "Eve")

    for _ in range(10):
        with pytest.raises(HTTPException) as exc_info:
            store.redeem_pair_invite("eve", "BOGUSCODE")
        # S-005 mask: yok / süresi dolmuş / kullanılmış kodlar 400 generic'e iner.
        assert exc_info.value.status_code == 400

    with pytest.raises(HTTPException) as exc_info:
        store.redeem_pair_invite("eve", "BOGUSCODE")
    assert exc_info.value.status_code == 429
    assert "Çok fazla davet denemesi" in exc_info.value.detail


# ---------------------------------------------------------------------------
# 38. Paket 5a regression — J1 empty PATCH guard
# ---------------------------------------------------------------------------

def test_update_profile_with_empty_payload_returns_400(store: InMemoryStore) -> None:
    """J1 — Boş PATCH payload no-op değil; 400 ile reddedilmeli (route
    exclude_unset=True ile çağırır, store boş dict alırsa kullanıcıya net hata döner)."""
    bootstrap_profiles(store)

    with pytest.raises(HTTPException) as exc_info:
        store.update_profile("alice", {})
    assert exc_info.value.status_code == 400
    assert exc_info.value.detail == "Güncellenecek alan yok."


# ---------------------------------------------------------------------------
# Backend Remaining Work — kalan B-XXX bulguları için regression testler
# ---------------------------------------------------------------------------

def test_add_memory_media_enforces_total_cap(store: InMemoryStore) -> None:
    """B-011 — Bir anıda toplam 30 medya. 30'u aşan append 400 ile reddedilir."""
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    # 25 medya ile başla.
    initial = [
        {"storage_path": f"memories/{couple_id}/m{i}.jpg", "media_type": "photo"}
        for i in range(25)
    ]
    memory = store.create_memory("alice", {"text": "Lots", "media": initial[:10]})
    # 10 daha ekle → 20 toplam
    store.add_memory_media("alice", memory["id"], initial[10:20])
    # 9 daha ekle → 29 toplam
    store.add_memory_media(
        "alice",
        memory["id"],
        [
            {"storage_path": f"memories/{couple_id}/extra{i}.jpg", "media_type": "photo"}
            for i in range(9)
        ],
    )
    # 2 daha → 31'i aşacak, 400.
    with pytest.raises(HTTPException) as exc_info:
        store.add_memory_media(
            "alice",
            memory["id"],
            [
                {"storage_path": f"memories/{couple_id}/over1.jpg", "media_type": "photo"},
                {"storage_path": f"memories/{couple_id}/over2.jpg", "media_type": "photo"},
            ],
        )
    assert exc_info.value.status_code == 400
    assert "en fazla 30" in exc_info.value.detail


def test_add_comment_hourly_cap(store: InMemoryStore) -> None:
    """B-012 — Bir anıya saatte 50'den fazla yorum girişi 429."""
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "Spam target", "media": []})
    for i in range(50):
        store.add_comment("alice", memory["id"], f"yorum {i}")
    with pytest.raises(HTTPException) as exc_info:
        store.add_comment("alice", memory["id"], "spam")
    assert exc_info.value.status_code == 429


def test_complete_bucket_item_rejects_solo_proof(store: InMemoryStore) -> None:
    """B-016 — Solo (couple_id=null) anı, couple bucket item'ına kanıt yapılamaz."""
    bootstrap_profiles(store)
    # Alice solo iken bir anı oluşturur.
    solo_memory = store.create_memory(
        "alice",
        {
            "text": "Solo proof",
            "media": [
                {"storage_path": "memories/alice/p.jpg", "media_type": "photo"}
            ],
        },
    )
    assert solo_memory["couple_id"] is None
    # Sonra pair oluyor.
    invite = store.create_pair_invite("alice", "bob@example.com")
    store.redeem_pair_invite("bob", invite["code"])
    item = store.create_bucket_item("alice", {"type": "place", "title": "Paris"})
    # Solo memory id'siyle complete denemesi → 400.
    with pytest.raises(HTTPException) as exc_info:
        store.complete_bucket_item("alice", item["id"], solo_memory["id"])
    assert exc_info.value.status_code == 400
    assert "bağlantıya ait" in exc_info.value.detail


def test_nudge_daily_cap(store: InMemoryStore) -> None:
    """B-026 — 24 saatte couple başına 50'den fazla dürtme 429."""
    from datetime import timedelta as _td

    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    # Dakika limitlerini bypass etmek için doğrudan eski notification entry'leri ekleyelim.
    now = utcnow()
    self_notifications = store.notifications.setdefault(couple_id, [])
    for i in range(50):
        self_notifications.append(
            {
                "id": f"n-{i}",
                "type": "think_of_you",
                "created_at": now - _td(hours=2),  # >1dk, <24h
            }
        )
    with pytest.raises(HTTPException) as exc_info:
        store.create_nudge("alice")
    assert exc_info.value.status_code == 429
    assert "Günlük dürtme" in exc_info.value.detail


def test_relationship_years_leap_year_aware() -> None:
    """B-033 — `delta.days // 365` yerine takvim-bazlı yıl sayısı."""
    from app.services.store import relationship_years as _rel_years

    # 4 yıllık aralık (1 leap year içerir): delta.days = 4*365 + 1 = 1461
    # Eski formül: 1461 // 365 = 4 ✅ (bu durumda aynı)
    assert _rel_years(date(2020, 1, 1), date(2024, 1, 1)) == 4
    # 1 yıl - 1 gün → 0 yıl olmalı (eski: (364) // 365 = 0 ✅)
    assert _rel_years(date(2020, 1, 1), date(2020, 12, 31)) == 0
    # Doğum günü öncesi → 0 yıl (start_date henüz "geçmemiş")
    assert _rel_years(date(2024, 6, 15), date(2025, 6, 14)) == 0
    # Doğum günü tam → 1 yıl
    assert _rel_years(date(2024, 6, 15), date(2025, 6, 15)) == 1
    # Future start_date → 0
    assert _rel_years(date(2030, 1, 1), date(2025, 1, 1)) == 0


def test_upload_presign_requires_content_length_in_schema() -> None:
    """B-036 — content_length zorunlu (None default kaldırıldı)."""
    from app.schemas.memory import UploadPresignRequest

    with pytest.raises(ValidationError):
        UploadPresignRequest(file_name="ok.jpg", content_type="image/jpeg")
    req = UploadPresignRequest(
        file_name="ok.jpg", content_type="image/jpeg", content_length=1024
    )
    assert req.content_length == 1024


def test_memory_create_request_media_max_length() -> None:
    """B-029 — MemoryCreateRequest.media max_length=10."""
    media = [
        {"storage_path": f"memories/couple/{i}.jpg", "media_type": "photo"}
        for i in range(11)
    ]
    with pytest.raises(ValidationError):
        MemoryCreateRequest(media=media)
    # 10 sınır içinde
    MemoryCreateRequest(media=media[:10])


def test_storage_path_regex_rejects_bad_bucket() -> None:
    """B-032 — storage_path bucket prefix whitelist."""
    from app.schemas.memory import MemoryMediaInput

    # Geçerli bucket
    MemoryMediaInput(storage_path="memories/uuid/file.jpg", media_type="photo")
    # Yanlış bucket
    with pytest.raises(ValidationError):
        MemoryMediaInput(storage_path="random/uuid/file.jpg", media_type="photo")
    # Path traversal
    with pytest.raises(ValidationError):
        MemoryMediaInput(storage_path="memories/../etc/passwd", media_type="photo")


def test_avatar_url_validation() -> None:
    """B-031 — avatar_url http(s):// formatı zorunlu."""
    # Geçerli
    ProfileUpdateRequest(avatar_url="https://cdn.example.com/avatar.jpg")
    # Düz text → reddedilir
    with pytest.raises(ValidationError):
        ProfileUpdateRequest(avatar_url="not a url")
    # None temizleme → kabul
    req = ProfileUpdateRequest(avatar_url=None)
    assert req.avatar_url is None


# ---------------------------------------------------------------------------
# Paket 6a — Backend bug-hunt teyit testleri
# ---------------------------------------------------------------------------


def test_relationship_counter_with_leap_year() -> None:
    """H2 — `delta.days // 365` artık yıllarda bir gün yutardı; tam-yıl
    karşılaştırması doğru olmalı. 2020-02-29 → 2025-02-28: 4 yıl, 5 değil
    (Şubat 29 henüz doluk göstermiyor)."""
    from app.services.store import relationship_years as _rel_years

    assert _rel_years(date(2020, 2, 29), date(2025, 2, 28)) == 4
    # Tam 5 yıl: 2020-02-29 → 2025-03-01 → 5 yıl.
    assert _rel_years(date(2020, 2, 29), date(2025, 3, 1)) == 5
    # Tam 4 yıl: 2020-02-29 → 2024-02-29 (leap day kendi yıl dönümü) → 4.
    assert _rel_years(date(2020, 2, 29), date(2024, 2, 29)) == 4


# ---- F5: Account deletion ---------------------------------------------------


def test_delete_account_archives_couple_first(store: InMemoryStore) -> None:
    """F5 — Aktif couple varken self-delete: önce couple arşivlenir
    (status=archived, her iki üyenin left_at'i set), sonra profil silinir.
    Partner için couple verisi (archived) erişilebilir kalır."""
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    assert couple_id is not None

    store.delete_account("alice")

    # Couple archived; her iki üyenin left_at'i set.
    couple = store.couples[couple_id]
    assert couple["status"] == "archived"
    memberships = couple["memberships"]
    assert memberships["alice"]["left_at"] is not None
    assert memberships["bob"]["left_at"] is not None
    # Alice profil silindi.
    assert "alice" not in store.profiles


def test_delete_account_removes_profile_and_memories(store: InMemoryStore) -> None:
    """F5 — Kullanıcının yazdığı tüm anılar silinir; profili silinir."""
    bootstrap_couple(store)
    alice_memory = store.create_memory("alice", {"text": "Alice'in anısı", "media": []})
    bob_memory = store.create_memory("bob", {"text": "Bob'un anısı", "media": []})

    store.delete_account("alice")

    assert "alice" not in store.profiles
    assert alice_memory["id"] not in store.memories
    # Bob'un anısı duruyor (yazarı Bob).
    assert bob_memory["id"] in store.memories


def test_delete_account_orphan_when_no_couple(store: InMemoryStore) -> None:
    """F5 — Solo kullanıcı (aktif couple yok) doğrudan profilini siler."""
    store.ensure_profile("solo", "solo@example.com", "Solo")
    memory = store.create_memory("solo", {"text": "tek başına", "media": []})
    assert memory["couple_id"] is None

    store.delete_account("solo")
    assert "solo" not in store.profiles
    assert memory["id"] not in store.memories


def test_delete_account_unknown_user_raises_404(store: InMemoryStore) -> None:
    with pytest.raises(HTTPException) as exc_info:
        store.delete_account("does-not-exist")
    assert exc_info.value.status_code == 404


def test_delete_account_removes_devices_and_invites(store: InMemoryStore) -> None:
    """F5 — Push token ve oluşturulmuş davetler de silinir."""
    bootstrap_profiles(store)
    store.register_device(
        "alice",
        {"token": "ExponentPushToken[abcdef0123456789]", "platform": "ios"},
    )
    invite = store.create_pair_invite("alice", "bob@example.com")
    assert invite["id"] in store.invites

    store.delete_account("alice")
    assert "alice" not in store.devices
    assert invite["id"] not in store.invites


# ---- C4: Capsule edit + delete (kontrat karar 5 ile güncellendi) ------------


def _future_open_at(days: int = 2) -> date:
    """Kontrat karar 2-3: open_at artık GÜN (date)."""
    return date.today() + timedelta(days=days)


def test_update_locked_capsule_succeeds(store: InMemoryStore) -> None:
    """Kontrat karar 5 — Locked kapsülün title/open_at oluşturan tarafından
    güncellenebilir. open_at tz→UTC dönüşümden geçer."""
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Eski başlık",
            "payload": "gizli mesajım",
            "open_at": _future_open_at(2),
            "media_path": None,
        },
    )
    new_open_date = _future_open_at(72)
    updated = store.update_future_capsule(
        "alice",
        capsule["id"],
        {"title": "Yeni başlık", "open_at": new_open_date},
    )
    assert updated["title"] == "Yeni başlık"
    expected = datetime.combine(
        new_open_date, time(0, 0), tzinfo=ZoneInfo("Europe/Istanbul")
    ).astimezone(timezone.utc)
    assert updated["open_at"] == expected
    # status hâlâ locked (open_at ileride).
    assert updated["status"] == "locked"


def test_update_available_capsule_409(store: InMemoryStore) -> None:
    """Kontrat karar 5 — open_at geçmişte (available durumu) → 409 (403'ten önce)."""
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Yakın kapsül",
            "payload": "kısa mesaj",
            "open_at": _future_open_at(2),
            "media_path": None,
        },
    )
    # Open_at'ı manuel geçmişe çek (available simülasyonu).
    store.future_capsules[capsule["id"]]["open_at"] = utcnow() - timedelta(minutes=1)

    with pytest.raises(HTTPException) as exc_info:
        store.update_future_capsule("alice", capsule["id"], {"title": "Yeni"})
    assert exc_info.value.status_code == 409
    assert "düzenlenemez" in exc_info.value.detail


def test_update_opened_capsule_409(store: InMemoryStore) -> None:
    """Kontrat karar 5 — Kapsül açıldıktan sonra düzenlenemez."""
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Açılacak",
            "payload": "ortaya çıkmış",
            "open_at": _future_open_at(2),
            "media_path": None,
        },
    )
    # Açılma zamanına çek + unlock.
    store.future_capsules[capsule["id"]]["open_at"] = utcnow() - timedelta(minutes=1)
    store.unlock_future_capsule("alice", capsule["id"])

    with pytest.raises(HTTPException) as exc_info:
        store.update_future_capsule("alice", capsule["id"], {"title": "Yeni"})
    assert exc_info.value.status_code == 409


def test_delete_locked_capsule_succeeds(store: InMemoryStore) -> None:
    """Kontrat karar 5 — Locked kapsül oluşturan tarafından silinebilir."""
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Silinecek",
            "payload": "silinecek mesaj",
            "open_at": _future_open_at(2),
            "media_path": None,
        },
    )
    store.delete_future_capsule("alice", capsule["id"])
    assert capsule["id"] not in store.future_capsules


def test_delete_opened_capsule_409(store: InMemoryStore) -> None:
    """Kontrat karar 5 — Açılmış kapsül silinemez."""
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Korunan",
            "payload": "açılmış mesaj",
            "open_at": _future_open_at(2),
            "media_path": None,
        },
    )
    store.future_capsules[capsule["id"]]["open_at"] = utcnow() - timedelta(minutes=1)
    store.unlock_future_capsule("alice", capsule["id"])

    with pytest.raises(HTTPException) as exc_info:
        store.delete_future_capsule("alice", capsule["id"])
    assert exc_info.value.status_code == 409
    assert "silinemez" in exc_info.value.detail


def test_update_capsule_extra_field_rejected() -> None:
    """C4 — FutureCapsuleUpdateRequest extra=forbid."""
    from app.schemas.engagement import FutureCapsuleUpdateRequest

    with pytest.raises(ValidationError):
        FutureCapsuleUpdateRequest(title="ok", status="opened")  # type: ignore[call-arg]
    with pytest.raises(ValidationError):
        FutureCapsuleUpdateRequest(payload="forbidden")  # type: ignore[call-arg]


def test_update_capsule_404_for_unknown(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    with pytest.raises(HTTPException) as exc_info:
        store.update_future_capsule("alice", "no-such-id", {"title": "x"})
    assert exc_info.value.status_code == 404


def test_update_capsule_cross_couple_403(store: InMemoryStore) -> None:
    """C4 — Başka couple'ın kapsülünü düzenlenemez (couple izolasyonu 403)."""
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Alice'in kapsülü",
            "payload": "couple içi",
            "open_at": _future_open_at(2),
            "media_path": None,
        },
    )
    store.ensure_profile("carol", "carol@example.com", "Carol")
    store.ensure_profile("dave", "dave@example.com", "Dave")
    other_invite = store.create_pair_invite("carol", "dave@example.com")
    store.redeem_pair_invite("dave", other_invite["code"])

    with pytest.raises(HTTPException) as exc_info:
        store.update_future_capsule("carol", capsule["id"], {"title": "hack"})
    assert exc_info.value.status_code == 403


def test_update_locked_capsule_empty_payload_rejected(store: InMemoryStore) -> None:
    """C4 — J1 parite: boş PATCH 400."""
    bootstrap_couple(store)
    capsule = store.create_future_capsule(
        "alice",
        {
            "title": "Boş PATCH",
            "payload": "test mesaj",
            "open_at": _future_open_at(2),
            "media_path": None,
        },
    )
    with pytest.raises(HTTPException) as exc_info:
        store.update_future_capsule("alice", capsule["id"], {})
    assert exc_info.value.status_code == 400


# ---- A9: Comment delete -----------------------------------------------------


def test_delete_comment_by_author_succeeds(store: InMemoryStore) -> None:
    """A9 — Yorum yazarı kendi yorumunu silebilir."""
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "ortak anı", "media": []})
    comment = store.add_comment("bob", memory["id"], "güzel anı")
    assert comment["id"] in [c["id"] for c in memory["comments"]]

    store.delete_memory_comment("bob", memory["id"], comment["id"])

    remaining = store.memories[memory["id"]]["comments"]
    assert all(c["id"] != comment["id"] for c in remaining)


def test_delete_comment_by_partner_403(store: InMemoryStore) -> None:
    """A9 — Yorum yazarı olmayan couple üyesi silemez."""
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "ortak anı", "media": []})
    comment = store.add_comment("bob", memory["id"], "güzel anı")

    with pytest.raises(HTTPException) as exc_info:
        store.delete_memory_comment("alice", memory["id"], comment["id"])
    assert exc_info.value.status_code == 403
    assert "sadece yazan kişi silebilir" in exc_info.value.detail


def test_delete_comment_404_for_unknown_id(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    memory = store.create_memory("alice", {"text": "ortak anı", "media": []})

    with pytest.raises(HTTPException) as exc_info:
        store.delete_memory_comment("alice", memory["id"], "missing-comment-id")
    assert exc_info.value.status_code == 404


# ---------------------------------------------------------------------------
# İlişki sayacı — takvim bazlı yıl/ay/gün ayrıştırması (relationship_breakdown)
# ---------------------------------------------------------------------------


def test_relationship_breakdown_exact_anniversary() -> None:
    """Tam yıl dönümü gününde months=0, days=0 olmalı."""
    assert relationship_breakdown(date(2020, 5, 10), date(2023, 5, 10)) == (3, 0, 0)
    assert relationship_breakdown(date(2020, 5, 10), date(2021, 5, 10)) == (1, 0, 0)


def test_relationship_breakdown_mid_month_borrow() -> None:
    """Gün borcu: now.day < start.day ise önceki ayın gün sayısı kadar borç alınır."""
    # 2024-01-20 + 1 ay = 2024-02-20; +19 gün = 2024-03-10 (Şubat 2024 = 29 gün).
    assert relationship_breakdown(date(2024, 1, 20), date(2024, 3, 10)) == (0, 1, 19)
    # Leap olmayan yıl: 2023-01-20 + 1 ay = 2023-02-20; +18 gün = 2023-03-10 (Şubat = 28).
    assert relationship_breakdown(date(2023, 1, 20), date(2023, 3, 10)) == (0, 1, 18)


def test_relationship_breakdown_leap_day_start() -> None:
    """Şubat 29 başlangıcı: yıl dönümü leap olmayan yıllarda Mart 1'de dolar."""
    # Şubat 28: yıl henüz dolmadı (relationship_years ile tutarlı).
    assert relationship_breakdown(date(2024, 2, 29), date(2025, 2, 28)) == (0, 11, 30)
    # Mart 1: 1 yıl + 1 gün — dateutil paritesi: Şubat 29 + 12 ay leap olmayan
    # yılda Şubat 28'e clamp'lenir, Mart 1 onun 1 gün sonrasıdır. (Negatif gün
    # fix'i öncesinde (1, 0, 0) idi.)
    assert relationship_breakdown(date(2024, 2, 29), date(2025, 3, 1)) == (1, 0, 1)
    # Leap day → leap day: tam 4 yıl.
    assert relationship_breakdown(date(2024, 2, 29), date(2028, 2, 29)) == (4, 0, 0)


def test_relationship_breakdown_month_end_start_no_negative_days() -> None:
    """YÜKSEK fix — başlangıç günü (29/30/31) önceki ayda yoksa gün borcu
    negatife düşüyordu: (2024-01-31 → 2024-03-01) eski kodda (0, 1, -1) idi.
    Clamp ile dateutil paritesi sağlanır."""
    assert relationship_breakdown(date(2024, 1, 31), date(2024, 3, 1)) == (0, 1, 1)
    assert relationship_breakdown(date(2023, 12, 31), date(2026, 3, 1)) == (2, 2, 1)


def test_relationship_breakdown_month_end_matrix() -> None:
    """Ay sonu başlangıçları (29/30/31) × Şubat sonu / Mart 1 / Mart 2,
    leap (2024) ve leap olmayan (2023) yıllar. Gün hiçbir hücrede negatif değil."""
    # Leap yıl: Şubat 2024 = 29 gün, önceki ay Ocak = 31 gün.
    assert relationship_breakdown(date(2024, 1, 29), date(2024, 2, 29)) == (0, 1, 0)
    assert relationship_breakdown(date(2024, 1, 29), date(2024, 3, 1)) == (0, 1, 1)
    assert relationship_breakdown(date(2024, 1, 29), date(2024, 3, 2)) == (0, 1, 2)
    assert relationship_breakdown(date(2024, 1, 30), date(2024, 2, 29)) == (0, 0, 30)
    assert relationship_breakdown(date(2024, 1, 30), date(2024, 3, 1)) == (0, 1, 1)
    assert relationship_breakdown(date(2024, 1, 30), date(2024, 3, 2)) == (0, 1, 2)
    assert relationship_breakdown(date(2024, 1, 31), date(2024, 2, 29)) == (0, 0, 29)
    assert relationship_breakdown(date(2024, 1, 31), date(2024, 3, 1)) == (0, 1, 1)
    assert relationship_breakdown(date(2024, 1, 31), date(2024, 3, 2)) == (0, 1, 2)
    # Leap olmayan yıl: Şubat 2023 = 28 gün.
    assert relationship_breakdown(date(2023, 1, 29), date(2023, 2, 28)) == (0, 0, 30)
    assert relationship_breakdown(date(2023, 1, 29), date(2023, 3, 1)) == (0, 1, 1)
    assert relationship_breakdown(date(2023, 1, 29), date(2023, 3, 2)) == (0, 1, 2)
    assert relationship_breakdown(date(2023, 1, 30), date(2023, 2, 28)) == (0, 0, 29)
    assert relationship_breakdown(date(2023, 1, 30), date(2023, 3, 1)) == (0, 1, 1)
    assert relationship_breakdown(date(2023, 1, 30), date(2023, 3, 2)) == (0, 1, 2)
    assert relationship_breakdown(date(2023, 1, 31), date(2023, 2, 28)) == (0, 0, 28)
    assert relationship_breakdown(date(2023, 1, 31), date(2023, 3, 1)) == (0, 1, 1)
    assert relationship_breakdown(date(2023, 1, 31), date(2023, 3, 2)) == (0, 1, 2)


def test_relationship_breakdown_invariants_sweep() -> None:
    """Geniş tarama: gün ASLA negatif olamaz. Tüm başlangıç günleri (1-31, ay
    sonları dahil) × çok sayıda offset için 0 <= days < 31 ve 0 <= months < 12;
    bileşenler toplam geçen günle kaba sınır içinde tutarlı olmalı."""
    offsets = list(range(1, 64)) + [364, 365, 366, 400, 730, 925, 1461]
    for year in (2023, 2024):
        for month in (1, 2, 6, 7, 12):
            last_day = calendar.monthrange(year, month)[1]
            for day in range(1, last_day + 1):
                start = date(year, month, day)
                for offset in offsets:
                    today = start + timedelta(days=offset)
                    years, months, days = relationship_breakdown(start, today)
                    label = f"start={start} today={today} → ({years},{months},{days})"
                    assert years >= 0, label
                    assert 0 <= months < 12, label
                    assert 0 <= days < 31, label
                    # Kaba yeniden-kurulum sınırı: yıl 365-366, ay 28-31 gün.
                    assert years * 365 + months * 28 + days <= offset, label
                    assert offset <= years * 366 + months * 31 + days, label


def test_relationship_breakdown_start_equals_today() -> None:
    """Başlangıç == bugün → tüm bileşenler sıfır."""
    today = date(2026, 6, 6)
    assert relationship_breakdown(today, today) == (0, 0, 0)


def test_build_relationship_counter_start_equals_today_all_zeros() -> None:
    """Sayaç ilk gün: years/months/days/total_days=0, hours sadece geçen saat."""
    now = datetime(2026, 6, 6, 15, 30, tzinfo=timezone.utc)
    counter = build_relationship_counter(date(2026, 6, 6), now)
    assert (counter.years, counter.months, counter.days) == (0, 0, 0)
    assert counter.total_days == 0
    assert counter.hours == 15


def test_relationship_counter_925_days_regression(store: InMemoryStore) -> None:
    """Regresyon: eski bug'da days=925 gösteriliyordu ("2 yıl 925 gün").
    Yeni kontrat: total_days=925, days yıl/ay sonrası kalan gün (<31)."""
    bootstrap_couple(store)
    start = utcnow().date() - timedelta(days=925)
    store.update_couple("alice", {"relationship_start_date": start})

    counter = store.build_dashboard("alice")["relationship_counter"]
    assert counter is not None
    assert counter.total_days == 925
    assert counter.years == 2
    assert 0 <= counter.months <= 11
    assert counter.days < 31
    assert counter.hours >= 925 * 24


def test_relationship_breakdown_walk_back_invariant() -> None:
    """Bugünden gün→ay→yıl geriye yürüyünce başlangıç tarihine dönülmeli.
    Ay sonu (29-31) başlangıçlarında clamp nedeniyle birebir round-trip
    matematiksel olarak garanti değildir (örn. 2024-01-31 → 2024-03-01 = (0,1,1),
    geri yürüyüş 01-29'a iner); o bölge `test_relationship_breakdown_invariants_sweep`
    ile kapsanır. Bu yüzden burada start.day <= 28 seçilir."""

    def _minus_months(value: date, months: int) -> date:
        index = value.year * 12 + (value.month - 1) - months
        year, month_zero_based = divmod(index, 12)
        return date(year, month_zero_based + 1, value.day)

    starts = [date(2020, 1, 1), date(2021, 6, 15), date(2022, 11, 28), date(2024, 2, 28)]
    offsets = [0, 1, 27, 59, 100, 365, 366, 400, 925, 1461]
    for start in starts:
        for offset in offsets:
            today = start + timedelta(days=offset)
            years, months, days = relationship_breakdown(start, today)
            walked = _minus_months(today - timedelta(days=days), months)
            walked = walked.replace(year=walked.year - years)
            assert walked == start, f"start={start} today={today} → ({years},{months},{days})"


# ---------------------------------------------------------------------------
# Anı medyası — deterministik sıralama
# ---------------------------------------------------------------------------


def test_memory_media_preserves_insertion_order(store: InMemoryStore) -> None:
    """InMemoryStore medyayı ekleniş sırasıyla döndürür (append-only liste).
    DatabaseStore created_at+id tiebreaker ile okumalar arası deterministik/stabil
    sıra garanti eder; ancak aynı batch'te eklenen medyalarda sıra tanımsızdır
    (created_at statement bazlı aynıdır, id uuid'dir) — yükleme sırası garanti edilmez."""
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    initial_paths = [f"memories/{couple_id}/photo-{i}.jpg" for i in range(3)]
    memory = store.create_memory(
        "alice",
        {
            "text": "sıralı medya",
            "media": [{"storage_path": p, "media_type": "photo"} for p in initial_paths],
        },
    )
    appended_paths = [f"memories/{couple_id}/extra-{i}.jpg" for i in range(2)]
    store.add_memory_media(
        "alice",
        memory["id"],
        [{"storage_path": p, "media_type": "photo"} for p in appended_paths],
    )

    result = store.get_memory("alice", memory["id"])
    assert [m["storage_path"] for m in result["media"]] == initial_paths + appended_paths


# ---------------------------------------------------------------------------
# Notification dispatch — claim (at-most-once) & invalid token cleanup
# ---------------------------------------------------------------------------


def _seed_pending_notification(
    store: InMemoryStore, couple_id: str, recipient: str, notif_id: str = "notif-x"
) -> dict:
    pending = {
        "id": notif_id,
        "couple_id": couple_id,
        "recipient_profile_id": recipient,
        "type": "nostalgia",
        "title": "Bir yıl önce bugün",
        "body": "Eski anını hatırla.",
        "created_at": utcnow(),
        "delivered_at": None,
    }
    store.notifications.setdefault(couple_id, []).append(pending)
    return pending


def test_claim_notification_first_call_wins(store: InMemoryStore) -> None:
    """At-most-once: ilk claim True döner ve delivered_at set edilir; ikinci
    claim False döner (zaten claim'li)."""
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    pending = _seed_pending_notification(store, couple_id, "bob")

    assert store.claim_notification("notif-x") is True
    assert pending["delivered_at"] is not None
    assert store.claim_notification("notif-x") is False


def test_claim_notification_missing_returns_false(store: InMemoryStore) -> None:
    assert store.claim_notification("does-not-exist") is False


def test_unmark_notification_returns_to_pending(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    couple_id = store.get_active_couple_id("alice")
    pending = _seed_pending_notification(store, couple_id, "bob")
    store.claim_notification("notif-x")
    assert pending["delivered_at"] is not None

    store.unmark_notification_delivered("notif-x")
    assert pending["delivered_at"] is None
    # Yeniden claim edilebilir olmalı (retry).
    assert store.claim_notification("notif-x") is True


def test_remove_push_token_deletes_token(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.register_device(
        "bob", {"token": "ExponentPushToken[bob1234567890]", "platform": "ios"}
    )
    assert store.get_user_push_tokens("bob") == ["ExponentPushToken[bob1234567890]"]

    store.remove_push_token("ExponentPushToken[bob1234567890]")
    assert store.get_user_push_tokens("bob") == []
    # Owner anahtarı boş listeyle kalmamalı (sözlük temizliği).
    assert "bob" not in store.devices


def test_remove_push_token_keeps_other_tokens(store: InMemoryStore) -> None:
    bootstrap_couple(store)
    store.register_device("bob", {"token": "ExponentPushToken[keep111]", "platform": "ios"})
    store.register_device("bob", {"token": "ExponentPushToken[drop222]", "platform": "ios"})

    store.remove_push_token("ExponentPushToken[drop222]")
    assert store.get_user_push_tokens("bob") == ["ExponentPushToken[keep111]"]
