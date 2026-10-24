from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.core.config import Settings
from app.schemas.memory import MemoryCreateRequest, MemoryMediaAppendRequest
from app.services.store import InMemoryStore


@pytest.fixture(params=["memory", "database"])
def store(request, monkeypatch):
    if request.param == "memory":
        yield InMemoryStore(**{name: {} for name in (
            "profiles", "devices", "invites", "couples", "memories", "bucket_items",
            "special_dates", "future_capsules", "notifications",
        )})
        return
    dsn = os.getenv("TEST_DATABASE_URL", "").strip()
    if not dsn:
        pytest.skip("TEST_DATABASE_URL tanımlı değil.")
    tmp_path = request.getfixturevalue("tmp_path")
    from psycopg import sql

    from app.services.db_store import DatabaseStore
    from scripts.migrate import run

    run(dsn)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_URL", dsn)
    monkeypatch.setenv("STORAGE_ROOT", str(tmp_path))
    monkeypatch.setenv("STORAGE_SIGNING_SECRET", "test-" + "x" * 32)
    instance = DatabaseStore(Settings())
    instance.db.execute(sql.SQL("truncate users cascade"))
    yield instance
    instance.db.close()


def make_user(store, name="alice"):
    user = store.create_user(f"{name}-{uuid4().hex}@example.com", "unused-test-hash")
    user_id = str(user["id"])
    store.ensure_profile(user_id, user["email"], name)
    return user_id


def pair(store):
    alice, bob = make_user(store), make_user(store, "bob")
    invite = store.create_pair_invite(alice, store.get_profile(bob)["email"])
    couple = store.redeem_pair_invite(bob, invite["code"])
    return alice, bob, couple["id"]


def photo(scope, name="photo.jpg"):
    return {"storage_path": f"memories/{scope}/{name}", "media_type": "photo"}


def notification_count(store):
    if isinstance(store, InMemoryStore):
        return sum(len(items) for items in store.notifications.values())
    return store._count("notifications_log")


def test_create_replay_returns_one_memory_media_and_notification(store):
    alice, _, couple_id = pair(store)
    payload = {"client_operation_id": str(uuid4()), "text": "Birlikte", "media": [photo(couple_id)]}
    first = store.create_memory(alice, payload)
    replay = store.create_memory(alice, payload)
    assert replay["id"] == first["id"]
    assert len(store.list_memories(alice, 100, 0)) == 1
    assert len(replay["media"]) == 1
    assert notification_count(store) == 1
    assert "_notification" not in replay


def test_same_operation_with_different_payload_conflicts(store):
    alice = make_user(store)
    payload = {"client_operation_id": str(uuid4()), "text": "İlk"}
    store.create_memory(alice, payload)
    with pytest.raises(HTTPException) as exc:
        store.create_memory(alice, {**payload, "text": "Başka"})
    assert exc.value.status_code == 409
    assert len(store.list_memories(alice, 100, 0)) == 1


def test_same_operation_is_independent_for_different_actors(store):
    alice, bob = make_user(store), make_user(store, "bob")
    payload = {"client_operation_id": str(uuid4()), "text": "Aynı"}
    first = store.create_memory(alice, payload)
    second = store.create_memory(bob, payload)
    assert first["id"] != second["id"]


def test_replay_checks_changed_scope(store):
    alice, _, _ = pair(store)
    payload = {"client_operation_id": str(uuid4()), "text": "Çift"}
    store.create_memory(alice, payload)
    store.update_couple(alice, {"status": "archived"})
    with pytest.raises(HTTPException) as exc:
        store.create_memory(alice, payload)
    assert exc.value.status_code == 409


@pytest.mark.parametrize("keyed", [True, False])
def test_create_keeps_resolved_solo_scope_when_pairing_interleaves(store, monkeypatch, keyed):
    from app.services.memory_operations import memory_request_hash

    alice, bob = make_user(store), make_user(store, "bob")
    payload = {"text": "Yalnız benim anım"}
    operation_id = str(uuid4())
    if keyed:
        payload["client_operation_id"] = operation_id
    original = store._create_memory

    def pair_before_write(*args, **kwargs):
        invite = store.create_pair_invite(alice, store.get_profile(bob)["email"])
        store.redeem_pair_invite(bob, invite["code"])
        return original(*args, **kwargs)

    monkeypatch.setattr(store, "_create_memory", pair_before_write)
    memory = store.create_memory(alice, payload)
    assert store.get_active_couple_id(alice) is not None
    assert memory["couple_id"] is None
    assert store.get_memory(alice, memory["id"])["couple_id"] is None
    with pytest.raises(HTTPException) as exc:
        store.get_memory(bob, memory["id"])
    assert exc.value.status_code == 403
    if keyed:
        if isinstance(store, InMemoryStore):
            operation = store.memory_write_operations[(alice, operation_id)]
        else:
            operation = store._get_one(
                "memory_write_operations", filters={"actor_profile_id": alice, "operation_id": operation_id}
            )
            assert operation["couple_id"] is None
        assert operation["request_hash"] == memory_request_hash("create", alice, None, payload)


def test_deleted_create_does_not_resurrect_on_replay(store):
    alice = make_user(store)
    payload = {"client_operation_id": str(uuid4()), "text": "Silinecek"}
    first = store.create_memory(alice, payload)
    store.delete_memory(alice, first["id"])
    with pytest.raises(HTTPException) as exc:
        store.create_memory(alice, payload)
    assert exc.value.status_code in (404, 409)
    assert store.list_memories(alice, 100, 0) == []


def test_keyless_create_preserves_independent_writes(store):
    alice = make_user(store)
    assert store.create_memory(alice, {"text": "Aynı"})["id"] != store.create_memory(
        alice, {"text": "Aynı"}
    )["id"]


def test_create_canonicalizes_optional_fields_uuid_and_datetime(store):
    alice = make_user(store)
    operation_id = uuid4()
    happened_at = datetime(2025, 1, 2, tzinfo=timezone.utc)
    first = store.create_memory(alice, {
        "client_operation_id": operation_id, "text": "Anı", "happened_at": happened_at,
    })
    canonical = MemoryCreateRequest(
        client_operation_id=str(operation_id), text="Anı", happened_at=happened_at.isoformat()
    ).model_dump(mode="json")
    assert store.create_memory(alice, canonical)["id"] == first["id"]


def test_concurrent_create_replay_is_single_write(store):
    alice, _, couple_id = pair(store)
    payload = {"client_operation_id": str(uuid4()), "text": "Tek", "media": [photo(couple_id)]}
    with ThreadPoolExecutor(max_workers=4) as executor:
        results = list(executor.map(lambda _: store.create_memory(alice, payload), range(8)))
    assert len({item["id"] for item in results}) == 1
    assert len(store.list_memories(alice, 100, 0)) == 1
    assert notification_count(store) == 1
    assert sum("_notification" in item for item in results) == 1


def test_create_rolls_back_media_notification_and_operation_after_failure(store, monkeypatch):
    alice, _, couple_id = pair(store)
    payload = {"client_operation_id": str(uuid4()), "text": "Tek", "media": [photo(couple_id)]}
    original = store._create_partner_notification

    def fail_after_notification(**kwargs):
        original(**kwargs)
        raise RuntimeError("injected after notification")

    with monkeypatch.context() as patch:
        patch.setattr(store, "_create_partner_notification", fail_after_notification)
        with pytest.raises(RuntimeError, match="injected"):
            store.create_memory(alice, payload)
    assert store.list_memories(alice, 100, 0) == []
    assert notification_count(store) == 0
    assert len(store.create_memory(alice, payload)["media"]) == 1
    assert notification_count(store) == 1


def test_append_replay_and_repeated_path_are_not_duplicated(store):
    alice = make_user(store)
    memory = store.create_memory(alice, {"text": "Anı"})
    operation_id = str(uuid4())
    media = [photo(alice)]
    first = store.add_memory_media(alice, memory["id"], media, client_operation_id=operation_id)
    replay = store.add_memory_media(alice, memory["id"], media, client_operation_id=operation_id)
    assert [item["id"] for item in replay["media"]] == [item["id"] for item in first["media"]]
    repeated = store.add_memory_media(alice, memory["id"], media, client_operation_id=str(uuid4()))
    assert len(repeated["media"]) == 1


def test_append_key_cannot_change_payload_or_target(store):
    alice = make_user(store)
    first = store.create_memory(alice, {"text": "Bir"})
    second = store.create_memory(alice, {"text": "İki"})
    operation_id = str(uuid4())
    store.add_memory_media(alice, first["id"], [photo(alice)], client_operation_id=operation_id)
    for target, media in ((first["id"], [photo(alice, "other.jpg")]), (second["id"], [photo(alice)])):
        with pytest.raises(HTTPException) as exc:
            store.add_memory_media(alice, target, media, client_operation_id=operation_id)
        assert exc.value.status_code == 409


def test_append_cannot_bypass_scope_or_storage_path_validation(store):
    alice, outsider = make_user(store), make_user(store, "outsider")
    memory = store.create_memory(alice, {"text": "Özel"})
    with pytest.raises(HTTPException) as exc:
        store.add_memory_media(outsider, memory["id"], [photo(outsider)], client_operation_id=str(uuid4()))
    assert exc.value.status_code in (403, 404)
    with pytest.raises(HTTPException) as exc:
        store.add_memory_media(alice, memory["id"], [photo(outsider)], client_operation_id=str(uuid4()))
    assert exc.value.status_code == 400


def test_concurrent_append_replay_adds_one_media(store):
    alice = make_user(store)
    memory = store.create_memory(alice, {"text": "Anı"})
    operation_id = str(uuid4())
    with ThreadPoolExecutor(max_workers=4) as executor:
        results = list(executor.map(
            lambda _: store.add_memory_media(
                alice, memory["id"], [photo(alice)], client_operation_id=operation_id
            ), range(8),
        ))
    assert all(len(item["media"]) == 1 for item in results)
    assert len(store.get_memory(alice, memory["id"])["media"]) == 1


def test_append_failure_rolls_back_media_and_operation(store, monkeypatch):
    alice = make_user(store)
    memory = store.create_memory(alice, {"text": "Anı"})
    operation_id = str(uuid4())
    original = store._add_memory_media

    def fail_after_media(*args, **kwargs):
        original(*args, **kwargs)
        raise RuntimeError("injected after media")

    with monkeypatch.context() as patch:
        patch.setattr(store, "_add_memory_media", fail_after_media)
        with pytest.raises(RuntimeError, match="injected after media"):
            store.add_memory_media(alice, memory["id"], [photo(alice)], client_operation_id=operation_id)
    assert store.get_memory(alice, memory["id"])["media"] == []
    assert len(store.add_memory_media(
        alice, memory["id"], [photo(alice)], client_operation_id=operation_id
    )["media"]) == 1


def test_operation_cannot_be_reused_between_create_and_append(store):
    alice = make_user(store)
    operation_id = str(uuid4())
    memory = store.create_memory(alice, {"text": "Anı", "client_operation_id": operation_id})
    with pytest.raises(HTTPException) as exc:
        store.add_memory_media(alice, memory["id"], [photo(alice)], client_operation_id=operation_id)
    assert exc.value.status_code == 409


def test_account_deletion_removes_its_operations(store):
    alice = make_user(store)
    store.create_memory(alice, {"text": "Anı", "client_operation_id": str(uuid4())})
    store.delete_account(alice)
    if isinstance(store, InMemoryStore):
        assert not any(key[0] == alice for key in store.memory_write_operations)
    else:
        assert store._count("memory_write_operations", filters={"actor_profile_id": alice}) == 0


def test_concurrent_append_operations_respect_total_limit(store):
    alice = make_user(store)
    memory = store.create_memory(alice, {"text": "Anı"})
    store.add_memory_media(alice, memory["id"], [photo(alice, f"existing-{i}.jpg") for i in range(29)])

    def append(index):
        try:
            store.add_memory_media(
                alice, memory["id"], [photo(alice, f"new-{index}.jpg")], client_operation_id=str(uuid4())
            )
            return 200
        except HTTPException as exc:
            return exc.status_code

    with ThreadPoolExecutor(max_workers=4) as executor:
        statuses = list(executor.map(append, range(4)))
    assert statuses.count(200) == 1
    assert statuses.count(400) == 3
    assert len(store.get_memory(alice, memory["id"])["media"]) == 30


def test_request_schemas_preserve_operation_id_and_reject_non_uuid4():
    from pydantic import ValidationError

    operation_id = uuid4()
    assert MemoryCreateRequest(text="Anı", client_operation_id=operation_id).client_operation_id == operation_id
    assert MemoryMediaAppendRequest(
        media=[photo(uuid4())], client_operation_id=operation_id
    ).client_operation_id == operation_id
    with pytest.raises(ValidationError):
        MemoryCreateRequest(text="Anı", client_operation_id="not-a-uuid")
