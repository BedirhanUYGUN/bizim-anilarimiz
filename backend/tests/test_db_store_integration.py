"""`DatabaseStore` entegrasyon testleri — gerçek PostgreSQL'e karşı koşar.

`TEST_DATABASE_URL` tanımlı değilse tüm dosya atlanır; böylece veritabanı
olmayan ortamlarda (ör. hızlı yerel koşum) test paketi yine yeşil kalır. CI bu
değişkeni tanımlar, dolayısıyla üretim veri katmanı her koşumda sınanır.

Kapsam iki yönlü:
  * her store metodunun SQL karşılığının gerçekten çalıştığı,
  * `InMemoryStore` ile `DatabaseStore`un aynı senaryoda aynı gözlemlenebilir
    sonucu ürettiği (parite).
"""

from __future__ import annotations

import os
import uuid
from datetime import date, timedelta
from pathlib import Path

import pytest

from app.core.config import Settings
from app.services.auth import hash_opaque_token, hash_password, utcnow
from app.services.store import InMemoryStore, capsule_min_open_date

TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL", "").strip()

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="TEST_DATABASE_URL tanımlı değil; entegrasyon testleri atlandı."
)

_TABLES = [
    "memory_write_operations",
    "auth_email_tokens",
    "refresh_tokens",
    "notifications_log",
    "bucket_list_completions",
    "bucket_list_items",
    "memory_comments",
    "memory_media",
    "memories",
    "future_capsules",
    "special_dates",
    "device_tokens",
    "pair_invites",
    "couple_members",
    "couples",
    "profiles",
    "users",
]

_SECRET = "test-" + "x" * 32


@pytest.fixture(scope="session")
def migrated_database() -> str:
    """Şemayı bir kez kur; migration koşucusunun kendisi de böylece sınanır."""
    import scripts.migrate as migrate

    migrate.run(TEST_DATABASE_URL)
    return TEST_DATABASE_URL


@pytest.fixture
def settings(tmp_path: Path, migrated_database: str, monkeypatch: pytest.MonkeyPatch) -> Settings:
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_URL", migrated_database)
    monkeypatch.setenv("STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("STORAGE_SIGNING_SECRET", _SECRET)
    monkeypatch.setenv("JWT_SECRET", _SECRET)
    monkeypatch.setenv("PUBLIC_API_BASE_URL", "http://testserver")
    return Settings()


@pytest.fixture
def store(settings: Settings):
    from app.services.db_store import DatabaseStore

    instance = DatabaseStore(settings)
    # Her test temiz bir tablodan başlar; testler arası sızıntı olmaz.
    from psycopg import sql

    instance.db.execute(
        sql.SQL("truncate table {} restart identity cascade").format(
            sql.SQL(", ").join(sql.Identifier(t) for t in _TABLES)
        )
    )
    yield instance
    instance.db.close()


@pytest.fixture
def memory_store() -> InMemoryStore:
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


# ---------------------------------------------------------------------------
# Yardımcılar
# ---------------------------------------------------------------------------


def _make_user(store, name: str) -> str:
    email = f"{name}-{uuid.uuid4().hex[:8]}@example.com"
    user = store.create_user(email, hash_password("cok-gizli-sifre"))
    store.ensure_profile(str(user["id"]), email, name.title())
    return str(user["id"])


def _pair(store, first: str, second: str) -> str:
    invite = store.create_pair_invite(first, store.get_profile(second)["email"])
    store.redeem_pair_invite(second, invite["code"])
    couple_id = store.get_active_couple_id(first)
    assert couple_id is not None
    return couple_id


# ---------------------------------------------------------------------------
# Kimlik doğrulama
# ---------------------------------------------------------------------------


def test_user_lifecycle(store) -> None:
    email = f"kayit-{uuid.uuid4().hex[:8]}@example.com"
    user = store.create_user(email, hash_password("cok-gizli-sifre"))

    assert store.get_user_by_id(str(user["id"]))["email"] == email
    # E-posta karşılaştırması büyük/küçük harfe duyarsız.
    assert store.get_user_by_email(email.upper())["id"] == user["id"]

    updated = store.update_user(str(user["id"]), {"email_verified_at": utcnow()})
    assert updated["email_verified_at"] is not None


def test_duplicate_email_is_conflict(store) -> None:
    from fastapi import HTTPException

    email = f"tekrar-{uuid.uuid4().hex[:8]}@example.com"
    store.create_user(email, hash_password("cok-gizli-sifre"))
    with pytest.raises(HTTPException) as exc:
        store.create_user(email.upper(), hash_password("cok-gizli-sifre"))
    assert exc.value.status_code == 409


def test_refresh_token_lifecycle(store) -> None:
    user_id = _make_user(store, "refresh")
    record = store.create_refresh_token(
        user_id, hash_opaque_token("ham-token"), utcnow() + timedelta(days=30), "pytest"
    )

    fetched = store.get_refresh_token(hash_opaque_token("ham-token"))
    assert fetched["id"] == record["id"]
    assert fetched["revoked_at"] is None

    store.revoke_refresh_token(str(record["id"]), replaced_by=None)
    assert store.get_refresh_token(hash_opaque_token("ham-token"))["revoked_at"] is not None


def test_revoke_all_refresh_tokens(store) -> None:
    user_id = _make_user(store, "coklu")
    for index in range(3):
        store.create_refresh_token(
            user_id, hash_opaque_token(f"t{index}"), utcnow() + timedelta(days=30)
        )
    assert store.revoke_user_refresh_tokens(user_id) == 3
    assert store.revoke_user_refresh_tokens(user_id) == 0


def test_email_token_is_single_use_and_expiring(store) -> None:
    user_id = _make_user(store, "eposta")
    store.create_email_token(
        user_id, "password_reset", hash_opaque_token("sifirla"), utcnow() + timedelta(hours=1)
    )

    assert store.consume_email_token(hash_opaque_token("sifirla"), "password_reset") is not None
    # İkinci kullanım başarısız.
    assert store.consume_email_token(hash_opaque_token("sifirla"), "password_reset") is None

    store.create_email_token(
        user_id, "verify_email", hash_opaque_token("suresi-dolmus"), utcnow() - timedelta(minutes=1)
    )
    assert store.consume_email_token(hash_opaque_token("suresi-dolmus"), "verify_email") is None
    # Amaç uyuşmazlığı da reddedilir.
    store.create_email_token(
        user_id, "verify_email", hash_opaque_token("dogrula"), utcnow() + timedelta(hours=1)
    )
    assert store.consume_email_token(hash_opaque_token("dogrula"), "password_reset") is None


def test_purge_expired_auth_tokens(store) -> None:
    user_id = _make_user(store, "temizlik")
    store.create_refresh_token(user_id, hash_opaque_token("eski"), utcnow() - timedelta(days=1))
    store.create_refresh_token(user_id, hash_opaque_token("yeni"), utcnow() + timedelta(days=1))
    store.create_email_token(
        user_id, "verify_email", hash_opaque_token("eski-mail"), utcnow() - timedelta(days=1)
    )

    assert store.purge_expired_auth_tokens() == 2
    assert store.get_refresh_token(hash_opaque_token("yeni")) is not None


# ---------------------------------------------------------------------------
# Profil ve cihaz
# ---------------------------------------------------------------------------


def test_profile_create_and_update(store) -> None:
    user_id = _make_user(store, "profil")
    profile = store.get_profile(user_id)
    assert profile["timezone"] == "Europe/Istanbul"
    assert profile["notification_enabled"] is True

    updated = store.update_profile(user_id, {"full_name": "Yeni Ad", "notify_nostalgia": False})
    assert updated["full_name"] == "Yeni Ad"
    assert updated["notify_nostalgia"] is False


def test_device_registration(store) -> None:
    from fastapi import HTTPException

    user_id = _make_user(store, "cihaz")
    token = "ExponentPushToken[abcdefghijklmnopqrst]"
    registered = store.register_device(user_id, {"token": token, "platform": "android"})
    assert registered["token"] == token
    assert store.get_user_push_tokens(user_id) == [token]

    # S-008: aynı token başka hesaba bağlanamaz.
    other_id = _make_user(store, "baska")
    with pytest.raises(HTTPException) as exc:
        store.register_device(other_id, {"token": token, "platform": "ios"})
    assert exc.value.status_code == 409

    store.unregister_device(user_id, token)
    assert store.get_user_push_tokens(user_id) == []


# ---------------------------------------------------------------------------
# Eşleşme
# ---------------------------------------------------------------------------


def test_pairing_flow(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    assert store.get_active_couple_id(alice) is None

    couple_id = _pair(store, alice, bob)
    assert store.get_active_couple_id(bob) == couple_id

    couple = store.get_couple(alice)
    assert {member["full_name"] for member in couple["members"]} == {"Alice", "Bob"}


def test_invite_recovery_and_expiry(store) -> None:
    from fastapi import HTTPException

    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    bob_email = store.get_profile(bob)["email"]
    invite = store.create_pair_invite(alice, bob_email)

    recovered = store.recover_pair_invite(bob_email)
    assert recovered["code"] == invite["code"]

    # Süresi geçmiş davet kullanılamaz.
    store._update(
        "pair_invites",
        filters={"id": invite["id"]},
        payload={"expires_at": utcnow() - timedelta(minutes=1)},
    )
    with pytest.raises(HTTPException):
        store.redeem_pair_invite(bob, invite["code"])


def test_couple_archive_and_restore(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)

    store.update_couple(alice, {"status": "archived"})
    assert store.get_active_couple_id(alice) is None

    restorable = store.get_restorable_couple(alice)
    assert restorable is not None
    store.restore_couple(alice)
    assert store.get_active_couple_id(alice) is not None


@pytest.mark.parametrize("resource_kind", ["memory", "capsule"])
def test_couple_archive_restore_preserves_media_bytes_and_scope(store, resource_kind: str) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    couple_id = _pair(store, alice, bob)
    bucket = "memories" if resource_kind == "memory" else "capsules"
    original_path = store.create_upload_presign(alice, "foto.png", bucket)["storage_path"]
    original_thumbnail = None
    expected_bytes = b"arsivlenip-geri-gelen-fotograf"
    store.storage.write(original_path, expected_bytes, content_type="image/png")
    if resource_kind == "memory":
        original_thumbnail = store.create_upload_presign(alice, "kucuk.png", bucket)["storage_path"]
        store.storage.write(original_thumbnail, b"kucuk-resim", content_type="image/png")
        memory = store.create_memory(
            alice,
            {"media": [{"storage_path": original_path, "thumbnail_path": original_thumbnail, "media_type": "photo"}]},
        )
        row_id, table, path_column = memory["media"][0]["id"], "memory_media", "storage_path"
    else:
        capsule = store.create_future_capsule(
            alice,
            {
                "title": "Arşivde korunan kapsül",
                "payload": "gelecege-mesaj",
                "media_path": original_path,
                "open_at": date.today() + timedelta(days=7),
            },
        )
        row_id, table, path_column = capsule["id"], "future_capsules", "media_path"
    # A separate solo scope must stay byte-for-byte intact through both moves.
    outsider = _make_user(store, "outside")
    outside_path = store.create_upload_presign(outsider, "ayri.png", "memories")["storage_path"]
    store.storage.write(outside_path, b"baska-kullanicinin-verisi", content_type="image/png")
    store.create_memory(outsider, {"media": [{"storage_path": outside_path, "media_type": "photo"}]})

    archived = store.update_couple(alice, {"status": "archived"})

    assert archived["status"] == "archived"
    archived_path = original_path.replace(f"/{couple_id}/", f"/archived-{couple_id}/", 1)
    archived_row = store._get_one(table, filters={"id": row_id})
    assert archived_row[path_column] == archived_path
    assert store.storage.read(original_path) is None
    assert store.storage.read(archived_path) == expected_bytes
    if original_thumbnail:
        archived_thumbnail = original_thumbnail.replace(f"/{couple_id}/", f"/archived-{couple_id}/", 1)
        assert archived_row["thumbnail_path"] == archived_thumbnail
        assert store.storage.read(original_thumbnail) is None
        assert store.storage.read(archived_thumbnail) == b"kucuk-resim"
    assert store.storage.read(outside_path) == b"baska-kullanicinin-verisi"

    restored = store.restore_couple(alice)

    assert restored["id"] == couple_id
    assert restored["status"] == "active"
    restored_row = store._get_one(table, filters={"id": row_id})
    assert restored_row[path_column] == original_path
    assert store.storage.read(original_path) == expected_bytes
    assert store.storage.read(archived_path) is None
    if original_thumbnail:
        assert restored_row["thumbnail_path"] == original_thumbnail
        assert store.storage.read(original_thumbnail) == b"kucuk-resim"
        assert store.storage.read(archived_thumbnail) is None
    assert store.storage.read(outside_path) == b"baska-kullanicinin-verisi"


@pytest.mark.parametrize("restoring_member", [0, 1])
def test_restore_keeps_pre_archive_private_history_and_attaches_only_archive_period(
    store, restoring_member: int
) -> None:
    from fastapi import HTTPException

    members = [_make_user(store, "alice"), _make_user(store, "bob")]
    private = {
        owner: store.create_memory(
            owner, {"text": "private history", "happened_at": utcnow() + timedelta(days=30)}
        )
        for owner in members
    }
    couple_id = _pair(store, *members)
    store.update_couple(members[0], {"status": "archived"})
    boundaries = {row["profile_id"]: row["left_at"] for row in store._archived_couple_members(couple_id)}
    during = {
        owner: store.create_memory(
            owner, {"text": "archive period", "happened_at": utcnow() - timedelta(days=30)}
        )
        for owner in members
    }
    for owner in members:
        # Exercise the inclusive creation boundary independently of happened_at.
        store._update("memories", filters={"id": during[owner]["id"]}, payload={"created_at": boundaries[owner]})

    store.restore_couple(members[restoring_member])

    for owner, partner in (members, members[::-1]):
        assert store.get_memory(owner, private[owner]["id"])["couple_id"] is None
        with pytest.raises(HTTPException) as exc_info:
            store.get_memory(partner, private[owner]["id"])
        assert exc_info.value.status_code == 403
        assert store.get_memory(partner, during[owner]["id"])["couple_id"] == couple_id
        assert private[owner]["id"] not in {row["id"] for row in store.list_memories(partner, 20, 0)}


@pytest.mark.parametrize("client_clock_offset", [-300, 300])
def test_archive_privacy_boundary_uses_database_creation_clock(store, monkeypatch, client_clock_offset: int) -> None:
    from psycopg import sql

    alice, bob = _make_user(store, "alice"), _make_user(store, "bob")
    private = store.create_memory(alice, {"text": "before archive, stays private"})
    couple_id = _pair(store, alice, bob)
    shifted_client_time = utcnow() + timedelta(seconds=client_clock_offset)
    monkeypatch.setattr("app.services.db_store.utcnow", lambda: shifted_client_time)
    database_before = store.db.fetch_value(sql.SQL("select clock_timestamp()"))
    store.update_couple(alice, {"status": "archived"})
    database_after = store.db.fetch_value(sql.SQL("select clock_timestamp()"))
    memberships = store._archived_couple_members(couple_id)
    assert all(database_before <= row["left_at"] <= database_after for row in memberships)
    during = store.create_memory(alice, {"text": "created during archive"})
    store.restore_couple(bob)
    assert store.get_memory(alice, private["id"])["couple_id"] is None
    assert store.get_memory(bob, during["id"])["couple_id"] == couple_id


def test_couple_relationship_dates(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)

    updated = store.update_couple(alice, {"relationship_start_date": date(2024, 1, 1)})
    assert str(updated["relationship_start_date"]).startswith("2024-01-01")


# ---------------------------------------------------------------------------
# Anılar
# ---------------------------------------------------------------------------


def test_memory_crud_and_feed(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)

    memory = store.create_memory(
        alice, {"text": "ilk anımız", "happened_at": utcnow(), "latitude": 41.0, "longitude": 29.0}
    )
    assert memory["text"] == "ilk anımız"

    feed = store.list_memories(bob, 20, 0)
    assert [item["id"] for item in feed] == [memory["id"]]

    detail = store.get_memory(bob, str(memory["id"]))
    assert detail["latitude"] is not None

    updated = store.update_memory(alice, str(memory["id"]), {"text": "güncellendi"})
    assert updated["text"] == "güncellendi"

    assert store.delete_memory(alice, str(memory["id"])) is True
    assert store.list_memories(alice, 20, 0) == []


def test_memory_requires_text_or_media(store) -> None:
    from fastapi import HTTPException

    alice = _make_user(store, "alice")
    with pytest.raises(HTTPException) as exc:
        store.create_memory(alice, {})
    assert exc.value.status_code == 400


def test_solo_memories_attach_only_when_requested(store) -> None:
    """Eşleşmeden önceki anılar yalnızca davet öyle açıldıysa couple'a taşınır."""
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    solo = store.create_memory(alice, {"text": "yalnız anı"})

    # Varsayılan davet: solo anılar alice'te kalır, bob görmez.
    _pair(store, alice, bob)
    assert store.list_memories(bob, 20, 0) == []
    assert [item["id"] for item in store.list_memories(alice, 20, 0)] == [solo["id"]]


def test_solo_memories_attach_when_invite_requests_it(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    solo = store.create_memory(alice, {"text": "yalnız anı"})

    invite = store.create_pair_invite(
        alice, store.get_profile(bob)["email"], attach_existing_memories=True
    )
    store.redeem_pair_invite(bob, invite["code"])
    assert [item["id"] for item in store.list_memories(bob, 20, 0)] == [solo["id"]]


def test_memory_comments(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)
    memory = store.create_memory(alice, {"text": "yorumlanacak"})

    comment = store.add_comment(bob, str(memory["id"]), "çok güzel")
    assert comment["body"] == "çok güzel"
    assert len(store.get_memory(alice, str(memory["id"]))["comments"]) == 1

    store.delete_memory_comment(bob, str(memory["id"]), str(comment["id"]))
    assert store.get_memory(alice, str(memory["id"]))["comments"] == []


def test_memories_map_covers_couple_and_solo(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    solo = store.create_memory(alice, {"text": "solo", "latitude": 40.0, "longitude": 28.0})
    _pair(store, alice, bob)
    shared = store.create_memory(alice, {"text": "ortak", "latitude": 41.0, "longitude": 29.0})
    store.create_memory(alice, {"text": "konumsuz"})

    marker_ids = {item["memory_id"] for item in store.memories_map(alice)}
    assert marker_ids == {solo["id"], shared["id"]}


def test_export_memories(store) -> None:
    alice = _make_user(store, "alice")
    store.create_memory(alice, {"text": "dışa aktarılacak"})
    rows, media = store.export_memories(alice)
    assert len(rows) == 1
    assert media == {}


# ---------------------------------------------------------------------------
# Bucket list
# ---------------------------------------------------------------------------


def test_bucket_item_state_machine(store) -> None:
    from fastapi import HTTPException

    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)

    item = store.create_bucket_item(alice, {"type": "place", "title": "Kapadokya"})
    assert item["status"] == "planned"

    updated = store.update_bucket_item(
        alice, str(item["id"]), {"type": "place", "title": "Kapadokya gezisi"}
    )
    assert updated["title"] == "Kapadokya gezisi"

    store.archive_bucket_item(alice, str(item["id"]))
    # Arşivlenmiş hedef tamamlanamaz.
    proof = store.create_memory(
        alice, {"media": [], "text": "kanıt"}
    )
    with pytest.raises(HTTPException):
        store.complete_bucket_item(alice, str(item["id"]), str(proof["id"]))

    store.unarchive_bucket_item(alice, str(item["id"]))
    assert store.list_bucket_items(alice)[0]["status"] == "planned"

    store.delete_bucket_item(alice, str(item["id"]))
    assert store.list_bucket_items(alice) == []


def test_bucket_item_requires_couple(store) -> None:
    from fastapi import HTTPException

    alice = _make_user(store, "alice")
    with pytest.raises(HTTPException) as exc:
        store.create_bucket_item(alice, {"type": "place", "title": "Tek başına"})
    assert exc.value.status_code == 400


# ---------------------------------------------------------------------------
# Özel günler ve kapsüller
# ---------------------------------------------------------------------------


def test_special_dates_crud(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)

    created = store.create_special_date(
        alice, {"title": "Yıldönümü", "event_date": date(2024, 12, 1), "category": "anniversary"}
    )
    assert store.list_special_dates(alice)[0]["title"] == "Yıldönümü"

    updated = store.update_special_date(alice, str(created["id"]), {"title": "Yeni başlık"})
    assert updated["title"] == "Yeni başlık"

    store.delete_special_date(alice, str(created["id"]))
    assert store.list_special_dates(alice) == []


def test_capsule_locked_payload_is_masked(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)

    capsule = store.create_future_capsule(
        alice,
        {"title": "Gelecek mektubu", "payload": "gizli mesaj", "open_at": date.today() + timedelta(days=30)},
    )
    assert capsule["status"] == "locked"

    # Kilitliyken partner ne başlığı ne içeriği görür.
    partner_view = store.list_future_capsules(bob)[0]
    assert partner_view["title"] is None
    assert partner_view["payload"] is None

    # Oluşturan başlığı görür.
    creator_view = store.list_future_capsules(alice)[0]
    assert creator_view["title"] == "Gelecek mektubu"


def test_capsule_unlock_after_open_date(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)
    # "Yarın" oluşturanın saat diliminde hesaplanır; UTC'ye göre kurulan bir
    # tarih günün belirli saatlerinde geçersiz olurdu.
    capsule = store.create_future_capsule(
        alice,
        {
            "title": "Yakında",
            "payload": "içerik burada",
            "open_at": capsule_min_open_date("Europe/Istanbul"),
        },
    )

    store._update(
        "future_capsules",
        filters={"id": capsule["id"]},
        payload={"open_at": utcnow() - timedelta(minutes=1)},
    )
    opened = store.unlock_future_capsule(bob, str(capsule["id"]))
    assert opened["payload"] == "içerik burada"

    # Açılmış kapsül silinemez — anı olarak kalır.
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc:
        store.delete_future_capsule(alice, str(capsule["id"]))
    assert exc.value.status_code == 409


def test_locked_capsule_can_be_deleted_by_creator(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)
    capsule = store.create_future_capsule(
        alice, {"title": "Vazgeçtim", "payload": "silinecek", "open_at": date.today() + timedelta(days=30)}
    )
    store.delete_future_capsule(alice, str(capsule["id"]))
    assert store.list_future_capsules(alice) == []


# ---------------------------------------------------------------------------
# Bildirimler ve panel
# ---------------------------------------------------------------------------


def test_nudge_and_notification_pipeline(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)

    store.create_nudge(alice)
    pending = store.list_pending_notifications()
    assert pending, "dürtme partner için bildirim kuyruğuna girmeli"

    notification_id = str(pending[0]["id"])
    assert store.claim_notification(notification_id) is True
    # İkinci kez sahiplenilemez.
    assert store.claim_notification(notification_id) is False

    store.unmark_notification_delivered(notification_id)
    assert any(str(item["id"]) == notification_id for item in store.list_pending_notifications())
    store.mark_notification_delivered(notification_id)


def test_dashboard_shape(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)
    store.update_couple(alice, {"relationship_start_date": date(2024, 1, 1)})
    store.create_special_date(
        alice, {"title": "Yıldönümü", "event_date": date(2024, 12, 1), "category": "anniversary"}
    )
    store.create_memory(alice, {"text": "son anı"})

    dashboard = store.build_dashboard(alice)
    assert dashboard["couple_id"] is not None
    assert dashboard["relationship_counter"] is not None
    assert dashboard["next_countdowns"]
    assert dashboard["last_memory_preview"] == "son anı"


def test_notifications_are_recipient_scoped(store) -> None:
    """A1 denetim bulgusu: panel yalnızca kullanıcının kendi bildirimlerini göstermeli."""
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)
    store.create_nudge(alice)  # alıcı: bob

    assert store.build_dashboard(alice)["notifications"] == []
    assert store.build_dashboard(bob)["notifications"]


# ---------------------------------------------------------------------------
# Dosya deposu
# ---------------------------------------------------------------------------


def test_upload_presign_and_roundtrip(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    couple_id = _pair(store, alice, bob)

    ticket = store.create_upload_presign(alice, "foto.jpg", "memories")
    assert ticket["storage_path"].startswith(f"memories/{couple_id}/")
    assert ticket["bucket"] == "memories"
    assert "token=" in ticket["upload_url"]

    store.storage.write(ticket["storage_path"], b"jpeg-verisi", content_type="image/jpeg")
    assert store._download_storage_object(ticket["storage_path"]) == b"jpeg-verisi"

    signed = store._create_signed_url(ticket["storage_path"])
    assert signed and "token=" in signed

    assert store._delete_storage_object(ticket["storage_path"]) is True
    assert store._download_storage_object(ticket["storage_path"]) is None


def test_account_deletion_removes_everything(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)
    store.create_memory(alice, {"text": "silinecek"})

    store.delete_account(alice)
    assert store.get_user_by_id(alice) is None
    assert store.get_active_couple_id(bob) is None


# ---------------------------------------------------------------------------
# Taşınan hesapların sahiplenilmesi
# ---------------------------------------------------------------------------


def test_new_accounts_count_as_password_set(store) -> None:
    """Normal kayıtta `password_set_at` doldurulur — sahiplenme yolu kapalıdır."""
    user_id = _make_user(store, "yeni")
    assert store.get_user_by_id(user_id)["password_set_at"] is not None


def test_migrated_account_is_found_by_device_token(store) -> None:
    user_id = _make_user(store, "tasinan")
    # Göç betiğinin ürettiği duruma getir.
    store.update_user(user_id, {"password_set_at": None})
    token = "ExponentPushToken[abcdefghijklmnopqrst]"
    store.register_device(user_id, {"token": token, "platform": "android"})

    found = store.get_user_by_device_token(token)
    assert found is not None
    assert str(found["id"]) == user_id
    assert found["password_set_at"] is None

    assert store.get_user_by_device_token("ExponentPushToken[zzzzzzzzzzzzzzzzzzzz]") is None


def test_claim_token_purpose_is_supported_by_the_schema(store) -> None:
    """`account_claim` enum değeri migration 0002 ile geldi; gerçekten yazılabilmeli."""
    user_id = _make_user(store, "sahiplenme")
    store.create_email_token(
        user_id, "account_claim", hash_opaque_token("sahiplen"), utcnow() + timedelta(minutes=15)
    )
    assert store.consume_email_token(hash_opaque_token("sahiplen"), "account_claim") is not None
    # Amaç ayrımı veritabanı seviyesinde de korunur.
    store.create_email_token(
        user_id, "password_reset", hash_opaque_token("sifirla"), utcnow() + timedelta(minutes=15)
    )
    assert store.consume_email_token(hash_opaque_token("sifirla"), "account_claim") is None


# ---------------------------------------------------------------------------
# Bakım işleri
# ---------------------------------------------------------------------------


def test_nostalgia_job_queues_and_is_idempotent(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)
    happened = utcnow() - timedelta(days=365)
    store.create_memory(alice, {"text": "bir yıl önce", "happened_at": happened})

    run_date = happened.date().replace(year=happened.year + 1)
    assert store.queue_nostalgia_notifications(run_date) > 0
    # dedupe_key sayesinde ikinci koşum yeni kayıt üretmez.
    assert store.queue_nostalgia_notifications(run_date) == 0


def test_unlock_due_capsules_job(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)
    capsule = store.create_future_capsule(
        alice, {"title": "Mektup", "payload": "gizli mesaj", "open_at": date.today() + timedelta(days=5)}
    )
    store._update(
        "future_capsules",
        filters={"id": capsule["id"]},
        payload={"open_at": utcnow() - timedelta(minutes=1)},
    )

    assert store.unlock_due_capsules() == 2  # iki uyeye birer bildirim
    assert store.unlock_due_capsules() == 0
    assert store.list_future_capsules(alice)[0]["status"] == "available"


def test_cleanup_expired_invites_job(store) -> None:
    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    invite = store.create_pair_invite(alice, store.get_profile(bob)["email"])
    store._update(
        "pair_invites",
        filters={"id": invite["id"]},
        payload={"expires_at": utcnow() - timedelta(days=30)},
    )

    assert store.cleanup_expired_invites(retention_days=7) == 1
    assert store.cleanup_expired_invites(retention_days=7) == 0


def test_cleanup_orphan_storage_keeps_referenced_and_recent(store) -> None:
    import os
    import time as time_module

    alice = _make_user(store, "alice")
    bob = _make_user(store, "bob")
    _pair(store, alice, bob)

    referenced = store.create_upload_presign(alice, "kayitli.jpg", "memories")
    orphan_old = store.create_upload_presign(alice, "yetim.jpg", "memories")
    orphan_new = store.create_upload_presign(alice, "yeni.jpg", "memories")
    for ticket in (referenced, orphan_old, orphan_new):
        store.storage.write(ticket["storage_path"], b"veri", content_type="image/jpeg")

    store.create_memory(
        alice,
        {
            "text": "kanıtlı",
            "media": [{"storage_path": referenced["storage_path"], "media_type": "photo"}],
        },
    )

    # Yalnızca eski yetim dosyayı eskitiyoruz.
    old_path = store.storage.resolve(*store.storage.split(orphan_old["storage_path"]))
    stale = time_module.time() - 48 * 3600
    os.utime(old_path, (stale, stale))

    assert store.cleanup_orphan_storage(older_than_hours=24) == 1
    assert store.storage.exists(referenced["storage_path"])
    assert store.storage.exists(orphan_new["storage_path"])
    assert not store.storage.exists(orphan_old["storage_path"])


# ---------------------------------------------------------------------------
# InMemoryStore ↔ DatabaseStore paritesi
# ---------------------------------------------------------------------------


def _scenario(store, *, make_user) -> dict:
    """Her iki store'da da aynı adımları uygula ve gözlemlenebilir sonucu topla."""
    alice = make_user(store, "alice")
    bob = make_user(store, "bob")
    invite = store.create_pair_invite(alice, store.get_profile(bob)["email"])
    store.redeem_pair_invite(bob, invite["code"])

    memory = store.create_memory(alice, {"text": "ortak anı", "latitude": 41.0, "longitude": 29.0})
    store.add_comment(bob, str(memory["id"]), "harika")
    item = store.create_bucket_item(alice, {"type": "place", "title": "Kapadokya"})
    store.create_special_date(
        alice, {"title": "Yıldönümü", "event_date": date(2024, 12, 1), "category": "anniversary"}
    )
    capsule = store.create_future_capsule(
        alice, {"title": "Mektup", "payload": "gizli mesaj", "open_at": date.today() + timedelta(days=10)}
    )
    store.update_couple(alice, {"relationship_start_date": date(2024, 1, 1)})

    feed = store.list_memories(bob, 20, 0)
    dashboard = store.build_dashboard(alice)
    return {
        "couple_members": sorted(m["full_name"] for m in store.get_couple(alice)["members"]),
        "feed_texts": [row["text"] for row in feed],
        "feed_comment_bodies": [c["body"] for row in feed for c in row.get("comments", [])],
        "map_count": len(store.memories_map(alice)),
        "bucket_titles": [row["title"] for row in store.list_bucket_items(alice)],
        "bucket_status": store.list_bucket_items(alice)[0]["status"],
        "special_titles": [row["title"] for row in store.list_special_dates(alice)],
        "capsule_status": store.list_future_capsules(alice)[0]["status"],
        "capsule_title_for_partner": store.list_future_capsules(bob)[0]["title"],
        "capsule_payload_for_partner": store.list_future_capsules(bob)[0]["payload"],
        "dashboard_keys": sorted(dashboard.keys()),
        "countdown_titles": [card.title for card in dashboard["next_countdowns"]],
        "last_memory_preview": dashboard["last_memory_preview"],
        "relationship_years": dashboard["relationship_counter"].years,
        "unused": (item["id"] is not None, capsule["id"] is not None),
    }


def _make_memory_user(store: InMemoryStore, name: str) -> str:
    user = store.create_user(f"{name}-{uuid.uuid4().hex[:8]}@example.com", hash_password("cok-gizli-sifre"))
    store.ensure_profile(str(user["id"]), user["email"], name.title())
    return str(user["id"])


def test_stores_agree_on_the_same_scenario(store, memory_store: InMemoryStore) -> None:
    """Aynı senaryo iki store'da aynı gözlemlenebilir sonucu vermeli.

    Bu test, taşıyıcı katman değişiminin (PostgREST → SQL) davranışı sessizce
    kaydırmadığını doğrular: iş kuralları tek yerde yaşıyor, altındaki depo
    değişse de dışarıya aynı şey görünüyor.
    """
    from_database = _scenario(store, make_user=_make_user)
    from_memory = _scenario(memory_store, make_user=_make_memory_user)

    # Kimlikler doğal olarak farklı; karşılaştırma gözlemlenebilir değerler üzerinde.
    from_database.pop("unused")
    from_memory.pop("unused")
    assert from_database == from_memory
