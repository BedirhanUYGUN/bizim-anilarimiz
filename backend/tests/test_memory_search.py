from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.deps import get_current_user_id, get_data_store
from app.api.routes.memories import router
from app.core.config import Settings
from app.services.store import InMemoryStore


@pytest.fixture(params=["memory", "database"])
def search_store(request, monkeypatch, tmp_path):
    if request.param == "memory":
        yield InMemoryStore(**{name: {} for name in (
            "profiles", "devices", "invites", "couples", "memories", "bucket_items",
            "special_dates", "future_capsules", "notifications",
        )})
        return
    dsn = os.getenv("TEST_DATABASE_URL", "").strip()
    if not dsn:
        pytest.skip("TEST_DATABASE_URL tanımlı değil.")
    from app.services.db_store import DatabaseStore
    from scripts.migrate import run

    run(dsn)
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("DATABASE_URL", dsn)
    monkeypatch.setenv("STORAGE_ROOT", str(tmp_path))
    monkeypatch.setenv("STORAGE_SIGNING_SECRET", "test-" + "x" * 32)
    instance = DatabaseStore(Settings())
    # Each test creates new users; no shared or external rows are removed here.
    yield instance
    instance.db.close()


def user(store, name="alice") -> str:
    created = store.create_user(f"{name}-{uuid4().hex}@example.com", "unused-test-hash")
    actor = str(created["id"])
    store.ensure_profile(actor, created["email"], name)
    return actor


def client(store, actor: str) -> TestClient:
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user_id] = lambda: actor
    app.dependency_overrides[get_data_store] = lambda: store
    return TestClient(app)


def test_search_finds_older_authorized_memory_before_pagination(search_store):
    actor = user(search_store)
    then = datetime(2020, 1, 1, tzinfo=timezone.utc)
    old = search_store.create_memory(actor, {"text": "Kapadokya balonu", "happened_at": then})
    for index in range(22):
        search_store.create_memory(actor, {"text": f"Yeni anı {index}"})
    response = client(search_store, actor).get("/memories", params={"q": "balonu", "limit": 1})
    assert response.status_code == 200
    assert [item["id"] for item in response.json()] == [old["id"]]


@pytest.mark.parametrize("needle,expected", [("ışık", "IŞIK"), ("izmir", "İZMİR"), ("I", "IŞIK"), ("İ", "İZMİR")])
def test_search_uses_consistent_turkish_case(search_store, needle, expected):
    actor = user(search_store)
    for text in ("IŞIK", "İZMİR"):
        search_store.create_memory(actor, {"text": text})
    response = client(search_store, actor).get("/memories", params={"q": needle})
    assert response.status_code == 200
    assert [item["text"] for item in response.json()] == [expected]


@pytest.mark.parametrize("needle", ["%", "_", "\\", "%' OR true --"])
def test_search_treats_wildcards_and_sql_as_literal_text(search_store, needle):
    actor, outsider = user(search_store), user(search_store, "outsider")
    wanted = search_store.create_memory(actor, {"text": "literal " + needle})
    search_store.create_memory(actor, {"text": "Other text"})
    search_store.create_memory(outsider, {"text": "private " + needle})
    response = client(search_store, actor).get("/memories", params={"q": needle})
    assert response.status_code == 200
    assert [item["id"] for item in response.json()] == [wanted["id"]]


def test_search_combines_shared_and_own_solo_without_partner_private_history(search_store):
    alice, bob, outsider = user(search_store), user(search_store, "bob"), user(search_store, "other")
    own = search_store.create_memory(alice, {"text": "ortak kelime kişisel"})
    search_store.create_memory(bob, {"text": "ortak kelime partnerin gizlisi"})
    search_store.create_memory(outsider, {"text": "ortak kelime yabancı"})
    invite = search_store.create_pair_invite(alice, search_store.get_profile(bob)["email"], False)
    search_store.redeem_pair_invite(bob, invite["code"])
    shared = search_store.create_memory(bob, {"text": "ortak kelime birlikte"})
    response = client(search_store, alice).get("/memories", params={"q": "kelime"})
    assert response.status_code == 200
    assert {item["id"] for item in response.json()} == {own["id"], shared["id"]}


@pytest.mark.parametrize("media_type", ["photo", "video", "note"])
def test_media_filter_applies_before_offset_and_does_not_duplicate_mixed_media(search_store, media_type):
    actor = user(search_store)
    then = datetime(2020, 1, 1, tzinfo=timezone.utc)
    by_type = {}
    for index, kind in enumerate(("photo", "video", "note")):
        media = [] if kind == "note" else [{"storage_path": f"memories/{actor}/{kind}.bin", "media_type": kind}]
        by_type[kind] = search_store.create_memory(
            actor, {"text": f"Anı {kind}", "media": media, "happened_at": then + timedelta(days=index)}
        )
    mixed = search_store.create_memory(actor, {"text": "karma", "media": [
        {"storage_path": f"memories/{actor}/a.jpg", "media_type": "photo"},
        {"storage_path": f"memories/{actor}/b.jpg", "media_type": "photo"},
        {"storage_path": f"memories/{actor}/c.mp4", "media_type": "video"},
    ]})
    response = client(search_store, actor).get("/memories", params={"media_type": media_type})
    expected = {by_type[media_type]["id"]} | ({mixed["id"]} if media_type != "note" else set())
    assert response.status_code == 200
    assert {item["id"] for item in response.json()} == expected
    assert len(response.json()) == len(expected)
    page = client(search_store, actor).get("/memories", params={"media_type": media_type, "limit": 1, "offset": 1})
    assert [item["id"] for item in page.json()] == ([] if media_type == "note" else [by_type[media_type]["id"]])


def test_equal_dates_have_stable_id_descending_pages_and_export_is_not_http_capped(search_store):
    actor = user(search_store)
    then = datetime(2020, 1, 1, tzinfo=timezone.utc)
    created = [
        search_store.create_memory(actor, {"text": f"same {index}", "happened_at": then})
        for index in range(103)
    ]
    expected = sorted((item["id"] for item in created), reverse=True)
    api = client(search_store, actor)
    first = api.get("/memories", params={"limit": 20}).json()
    second = api.get("/memories", params={"limit": 20, "offset": 20}).json()
    assert [item["id"] for item in first + second] == expected[:40]
    exported, _ = search_store.export_memories(actor)
    assert [item["id"] for item in exported] == expected


def test_empty_search_preserves_list_response_and_invalid_filters_are_rejected(search_store):
    actor = user(search_store)
    wanted = search_store.create_memory(actor, {"text": "Not"})
    api = client(search_store, actor)
    assert [item["id"] for item in api.get("/memories", params={"q": "   "}).json()] == [wanted["id"]]
    for params in ({"q": "x" * 201}, {"media_type": "all"}, {"limit": 101}, {"offset": -1}):
        assert api.get("/memories", params=params).status_code == 422


@pytest.mark.parametrize("search_store", ["database"], indirect=True)
def test_postgres_has_scope_order_and_substring_indexes(search_store):
    from psycopg import sql

    names = search_store.db.fetch_all(sql.SQL("select indexname from pg_indexes where tablename='memories'"))
    assert {"idx_memories_couple_page", "idx_memories_solo_page", "idx_memories_search_trgm"} <= {
        item["indexname"] for item in names
    }
