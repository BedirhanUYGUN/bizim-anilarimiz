"""Bağlantının karşı tarafın onayıyla geri açılması ve eski bağlantı anıları."""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from conftest import accept, auth, decline, error_code, make_user, pair, race, separated_couple, travel
from fastapi import HTTPException
from psycopg import sql

from app.services.restore_requests import (
    RESTORE_DECLINE_COOLDOWN,
    RESTORE_REQUEST_INTERVAL,
    RESTORE_REQUEST_TTL,
    ensure_restore_request_allowed,
    restore_request_view,
)

MINUTE = timedelta(minutes=1)
INSTANT = timedelta(microseconds=1)
NOW = datetime(2026, 6, 1, tzinfo=timezone.utc)


def _row(status: str, **extra) -> dict:
    return {
        "requester_profile_id": "alice",
        "responder_profile_id": "bob",
        "status": status,
        "created_at": NOW,
        "expires_at": NOW + RESTORE_REQUEST_TTL,
        "responded_at": None,
        **extra,
    }


# --- Süre kuralları (tam sınırlar) -----------------------------------------


def test_pending_request_expires_exactly_after_fourteen_days() -> None:
    end = NOW + timedelta(days=14)
    assert restore_request_view([_row("pending")], "bob", end - INSTANT)["status"] == "pending"
    assert restore_request_view([_row("pending")], "bob", end) is None


def test_declined_request_blocks_only_the_requester_for_thirty_days() -> None:
    declined_at = NOW + timedelta(days=3)
    rows = [_row("declined", responded_at=declined_at)]
    end = declined_at + timedelta(days=30)

    assert restore_request_view(rows, "alice", end - INSTANT)["retry_after"] == end
    assert restore_request_view(rows, "bob", end - INSTANT) is None
    assert error_code(ensure_restore_request_allowed, rows, "alice", end - INSTANT) == 429
    assert error_code(ensure_restore_request_allowed, rows, "bob", end - INSTANT) is None
    assert restore_request_view(rows, "alice", end) is None
    assert error_code(ensure_restore_request_allowed, rows, "alice", end) is None


def test_one_request_per_seven_days() -> None:
    rows = [_row("cancelled", responded_at=NOW)]
    end = NOW + timedelta(days=7)
    assert error_code(ensure_restore_request_allowed, rows, "alice", end - INSTANT) == 429
    assert error_code(ensure_restore_request_allowed, rows, "alice", end) is None


# --- Onay akışı -------------------------------------------------------------


def test_couple_never_reopens_without_partner_consent(any_store) -> None:
    alice, bob = separated_couple(any_store)
    assert any_store.get_restorable_couple(alice)["requires_consent"] is True

    with pytest.raises(HTTPException) as exc:
        any_store.restore_couple(alice)
    assert exc.value.status_code == 409
    assert exc.value.detail == (
        "Geri bağlanmak için eski partnerinin onayı gerekiyor. Uygulamayı güncelleyip istek gönderebilirsin."
    )
    any_store.create_restore_request(alice)
    # Gönderen kendi isteğini ne kabul edebilir ne reddedebilir.
    assert error_code(accept, any_store, alice) == 409
    assert error_code(decline, any_store, alice) == 409
    assert error_code(any_store.restore_couple, alice) == 409
    assert error_code(any_store.cancel_restore_request, bob) == 404
    assert any_store.get_active_couple_id(alice) is None

    couple = accept(any_store, bob)
    assert any_store.get_active_couple_id(alice) == any_store.get_active_couple_id(bob) == couple["id"]


def test_request_is_visible_to_both_sides(any_store) -> None:
    alice, bob = separated_couple(any_store)
    outgoing = any_store.create_restore_request(alice)["request"]
    incoming = any_store.get_restorable_couple(bob)["request"]
    assert (outgoing["direction"], incoming["direction"]) == ("outgoing", "incoming")
    assert outgoing["status"] == incoming["status"] == "pending"
    assert outgoing["expires_at"] - outgoing["created_at"] == RESTORE_REQUEST_TTL
    assert error_code(any_store.create_restore_request, alice) == 409
    assert error_code(any_store.create_restore_request, bob) == 409


def test_old_app_restore_counts_as_acceptance_of_incoming_request(any_store) -> None:
    alice, bob = separated_couple(any_store)
    any_store.create_restore_request(alice)
    assert any_store.restore_couple(bob)["status"] == "active"


def test_old_app_restore_never_accepts_a_request_from_an_older_couple(any_store) -> None:
    alice, bob = separated_couple(any_store)
    carol = make_user(any_store, "Carol")
    time.sleep(0.05)  # Windows saati kaba ilerler; iki ayrılık aynı ana düşmesin.
    latest = pair(any_store, carol, bob)
    any_store.update_couple(bob, {"status": "archived"})
    # Bob ekranda Carol'ı görürken daha eski partneri Alice istek gönderir.
    older = any_store.create_restore_request(alice)["archived_couple_id"]
    with pytest.raises(HTTPException) as exc:
        any_store.restore_couple(bob)
    assert exc.value.status_code == 409
    assert "güncelleyip istek gönderebilirsin" in exc.value.detail
    assert any_store.get_active_couple_id(bob) is None

    # İstek tüketilmez; yanıtlanınca en son çiftin isteği eskisi gibi kabul sayılır.
    any_store.decline_restore_request(bob, older)
    any_store.create_restore_request(carol)
    assert any_store.restore_couple(bob)["id"] == latest


def test_restore_is_immediate_when_partner_account_is_gone(any_store) -> None:
    alice, bob = separated_couple(any_store)
    any_store.create_restore_request(alice)
    any_store.delete_account(bob)

    view = any_store.get_restorable_couple(alice)
    assert (view["requires_consent"], view["request"], view["partner"]) == (False, None, None)
    assert error_code(any_store.create_restore_request, alice) == 409
    assert any_store.restore_couple(alice)["status"] == "active"


def test_decline_blocks_requester_but_not_decliner(any_store) -> None:
    alice, bob = separated_couple(any_store)
    any_store.create_restore_request(alice)
    assert decline(any_store, bob)["request"] is None
    assert any_store.get_restorable_couple(alice)["request"]["status"] == "declined"
    assert error_code(accept, any_store, bob) == 409

    travel(any_store, alice, RESTORE_DECLINE_COOLDOWN - MINUTE)
    assert error_code(any_store.create_restore_request, alice) == 429
    travel(any_store, alice, MINUTE)
    any_store.create_restore_request(alice)
    decline(any_store, bob)
    # Reddeden kişi beklemeden kendisi isteyebilir.
    any_store.create_restore_request(bob)
    assert accept(any_store, alice)["status"] == "active"


def test_cancelled_request_can_be_repeated_after_seven_days(any_store) -> None:
    alice, bob = separated_couple(any_store)
    any_store.create_restore_request(alice)
    assert any_store.cancel_restore_request(alice)["request"] is None
    assert error_code(accept, any_store, bob) == 409
    travel(any_store, alice, RESTORE_REQUEST_INTERVAL - MINUTE)
    assert error_code(any_store.create_restore_request, alice) == 429
    travel(any_store, alice, MINUTE)
    any_store.create_restore_request(alice)


def test_expired_request_cannot_be_accepted_and_is_replaced(any_store) -> None:
    alice, bob = separated_couple(any_store)
    any_store.create_restore_request(alice)
    travel(any_store, alice, RESTORE_REQUEST_TTL - MINUTE)
    assert any_store.get_restorable_couple(bob)["request"] is not None
    travel(any_store, alice, MINUTE)
    assert any_store.get_restorable_couple(bob)["request"] is None
    assert error_code(accept, any_store, bob) == 409
    assert error_code(any_store.restore_couple, bob) == 409
    any_store.create_restore_request(alice)
    accept(any_store, bob)


def test_request_is_rejected_when_either_side_is_paired(any_store) -> None:
    alice, bob = separated_couple(any_store)
    any_store.create_restore_request(alice)
    pair(any_store, make_user(any_store, "Carol"), bob)
    assert error_code(accept, any_store, bob) == 409
    assert any_store.get_active_couple_id(alice) is None
    # Başarısız kabul isteği tüketmez: gönderen hâlâ geri çekebilir.
    any_store.cancel_restore_request(alice)
    assert error_code(any_store.create_restore_request, alice) == 409
    assert error_code(any_store.create_restore_request, bob) == 409


def test_incoming_request_stays_reachable_after_a_later_separation(any_store) -> None:
    alice, bob = separated_couple(any_store)
    couple_id = any_store.create_restore_request(alice)["archived_couple_id"]
    pair(any_store, make_user(any_store, "Carol"), bob)
    any_store.update_couple(bob, {"status": "archived"})

    view = any_store.get_restorable_couple(bob)
    assert (view["archived_couple_id"], view["request"]["direction"]) == (couple_id, "incoming")
    assert accept(any_store, bob)["id"] == couple_id


def test_users_without_a_past_couple_get_not_found(any_store) -> None:
    loner = make_user(any_store, "Loner")
    view = any_store.get_restorable_couple(loner)
    assert (view["requires_consent"], view["request"]) == (False, None)
    for call in (
        any_store.create_restore_request,
        any_store.cancel_restore_request,
        any_store.restore_couple,
    ):
        assert error_code(call, loner) == 404
    for answer in (any_store.accept_restore_request, any_store.decline_restore_request):
        assert error_code(answer, loner, str(uuid4())) == 409


def test_answer_applies_only_to_the_request_on_the_screen(any_store) -> None:
    """İki eski partnerden bekleyen istek varken yanıt, görülen isteğe gider."""
    alice, bob = separated_couple(any_store)
    carol = make_user(any_store, "Carol")
    carol_couple = pair(any_store, carol, bob)
    any_store.update_couple(bob, {"status": "archived"})
    alice_couple = any_store.create_restore_request(alice)["archived_couple_id"]
    assert any_store.create_restore_request(carol)["archived_couple_id"] == carol_couple

    assert any_store.get_restorable_couple(bob)["archived_couple_id"] == alice_couple
    # Ekran açıkken Alice vazgeçer; Bob'un "kabul"ü sıradaki isteğe kaymamalı.
    any_store.cancel_restore_request(alice)
    for answer in (any_store.accept_restore_request, any_store.decline_restore_request):
        with pytest.raises(HTTPException) as exc:
            answer(bob, alice_couple)
        assert exc.value.status_code == 409
        assert exc.value.detail == "Bu istek artık geçerli değil. Güncel durumu kontrol et."
    assert any_store.get_active_couple_id(bob) is None
    # Üyesi olmayan biri başka çiftin isteğini yanıtlayamaz.
    assert error_code(any_store.accept_restore_request, alice, carol_couple) == 409
    # Yeni istek eskisinden sonra gelse de kendi kimliğiyle kabul edilebilir.
    assert any_store.accept_restore_request(bob, carol_couple)["id"] == carol_couple


# --- Eşzamanlılık -----------------------------------------------------------


def _active_couples(store, user_id: str) -> int:
    if hasattr(store, "couples"):
        return sum(
            user_id in couple["member_ids"] and couple["memberships"][user_id]["left_at"] is None
            for couple in store.couples.values()
        )
    return store.db.fetch_value(
        sql.SQL("select count(*) from couple_members where profile_id = %s and left_at is null"), [user_id]
    )


def test_two_simultaneous_accepts_open_the_couple_once(any_store) -> None:
    alice, bob = separated_couple(any_store)
    any_store.create_restore_request(alice)

    def answer() -> None:
        accept(any_store, bob)

    assert set(race(any_store, [alice, bob], answer, answer)) == {None, 409}
    assert _active_couples(any_store, alice) == _active_couples(any_store, bob) == 1


def test_simultaneous_accept_and_cancel_have_one_winner(any_store) -> None:
    alice, bob = separated_couple(any_store)
    any_store.create_restore_request(alice)
    accepted, cancelled = race(
        any_store,
        [alice, bob],
        lambda: accept(any_store, bob),
        lambda: any_store.cancel_restore_request(alice),
    )
    assert (accepted, cancelled) in [(None, 404), (409, None)]
    assert _active_couples(any_store, bob) == (1 if accepted is None else 0)


def test_simultaneous_accept_and_new_pairing_have_one_winner(any_store) -> None:
    alice, bob = separated_couple(any_store)
    carol = make_user(any_store, "Carol")
    any_store.create_restore_request(alice)
    invite = any_store.create_pair_invite(carol, any_store.get_profile(bob)["email"])
    accepted, paired = race(
        any_store,
        [alice, bob],
        lambda: accept(any_store, bob),
        lambda: any_store.redeem_pair_invite(bob, invite["code"]),
    )
    assert (accepted, paired) in [(None, 400), (409, None)]
    # Kaybeden işlem yarım kayıt bırakmaz.
    assert _active_couples(any_store, bob) == 1
    assert _active_couples(any_store, alice) == (1 if accepted is None else 0)
    assert _active_couples(any_store, carol) == (1 if paired is None else 0)


# --- Uçlar ve e-posta -------------------------------------------------------


def test_restore_request_endpoints(any_store, client, mailer) -> None:
    alice, bob = separated_couple(any_store)
    any_store.update_profile(alice, {"full_name": '<img src=x onerror="alert(1)">\r\nBcc: kurban@example.com'})

    created = client.post("/couple/restore-requests", headers=auth(any_store, alice))
    assert created.status_code == 201
    assert created.json()["requires_consent"] is True
    assert set(created.json()["request"]) == {"direction", "status", "created_at", "expires_at", "retry_after"}

    answer = {"archived_couple_id": created.json()["archived_couple_id"]}
    assert client.post("/couple/restore-requests/accept", headers=auth(any_store, bob)).status_code == 422

    [message] = mailer.sent
    assert message["to"] == any_store.get_user_by_id(bob)["email"]
    assert "<img" not in message["html"]
    assert "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;" in message["html"]
    # Ad mesaj taşıma aracı olamaz: konuda hiç yok, gövdede en çok 40 karakter.
    assert message["subject"] == "Bizim Anılarımız — yeniden bağlanma isteği"
    assert "kurban@example.com" not in message["html"] + message["text"]
    for part in (message["html"], message["text"]):
        assert "14 gün" in part and "cevap vermezsen bağlantı kurulmaz" in part and "giriş yap" in part

    declined = client.post("/couple/restore-requests/decline", json=answer, headers=auth(any_store, bob))
    assert (declined.status_code, declined.json()["request"]) == (200, None)
    assert client.get("/couple/restorable", headers=auth(any_store, alice)).json()["request"]["retry_after"]

    assert client.post("/couple/restore-requests", headers=auth(any_store, bob)).status_code == 201
    cancelled = client.delete("/couple/restore-requests", headers=auth(any_store, bob))
    assert (cancelled.status_code, cancelled.json()["request"]) == (200, None)

    travel(any_store, bob, RESTORE_REQUEST_INTERVAL)
    assert client.post("/couple/restore-requests", headers=auth(any_store, bob)).status_code == 201
    accepted = client.post("/couple/restore-requests/accept", json=answer, headers=auth(any_store, alice))
    assert (accepted.status_code, accepted.json()["status"]) == (200, "active")


def test_mail_failure_does_not_fail_the_request(any_store, client, mailer, monkeypatch) -> None:
    alice, bob = separated_couple(any_store)

    def explode(**_message) -> bool:
        raise RuntimeError("posta servisi yok")

    monkeypatch.setattr(mailer, "_send", explode)
    assert client.post("/couple/restore-requests", headers=auth(any_store, alice)).status_code == 201
    assert any_store.get_restorable_couple(bob)["request"]["status"] == "pending"


def test_restore_request_creation_is_rate_limited(any_store, client) -> None:
    headers = auth(any_store, make_user(any_store, "Loner"))
    codes = [client.post("/couple/restore-requests", headers=headers).status_code for _ in range(6)]
    assert codes == [404] * 5 + [429]


# --- Eski bağlantıdaki anılar (A2) ------------------------------------------


@pytest.fixture
def separated(any_store) -> dict[str, str]:
    """Ayrılmış çift; iki tarafın da konumlu birer anısı, alice'inkinde iki yorum var."""
    alice, bob = make_user(any_store, "Alice"), make_user(any_store, "Bob")
    pair(any_store, alice, bob)
    place = {"latitude": 41.0, "longitude": 29.0}
    own = any_store.create_memory(alice, {"text": "deniz kenarı alice", **place})["id"]
    other = any_store.create_memory(bob, {"text": "deniz kenarı bob", **place})["id"]
    any_store.add_comment(alice, own, "kendi yorumum")
    any_store.add_comment(bob, own, "partnerin yorumu")
    any_store.update_couple(alice, {"status": "archived"})
    return {"alice": alice, "bob": bob, "own": own, "other": other}


def _visible(store, user_id: str) -> set[str]:
    return {row["id"] for row in store.list_memories(user_id, 50, 0)}


def test_each_side_keeps_only_their_own_memories(any_store, separated) -> None:
    alice, own = separated["alice"], separated["own"]
    assert _visible(any_store, alice) == {own}
    assert _visible(any_store, separated["bob"]) == {separated["other"]}
    assert [m["id"] for m in any_store.list_memories(alice, 20, 0, q="deniz")] == [own]
    assert any_store.list_memories(alice, 20, 0, media_type="photo") == []
    assert any_store.list_memories(alice, 20, 1) == []
    assert [pin["memory_id"] for pin in any_store.memories_map(alice)] == [own]
    exported, _ = any_store.export_memories(alice)
    assert [m["id"] for m in exported] == [own]
    assert error_code(any_store.get_memory, alice, separated["other"]) == 403

    for memory in (any_store.get_memory(alice, own), exported[0]):
        assert memory["archived"] is True
        assert [comment["body"] for comment in memory["comments"]] == ["kendi yorumum"]


def test_new_partner_never_sees_memories_of_the_old_couple(any_store, separated) -> None:
    carol = make_user(any_store, "Carol")
    pair(any_store, separated["alice"], carol)
    new = any_store.create_memory(separated["alice"], {"text": "yeni ortak anı"})["id"]

    assert _visible(any_store, separated["alice"]) == {separated["own"], new}
    assert any_store.get_memory(separated["alice"], new)["archived"] is False
    assert _visible(any_store, carol) == {new}
    assert any_store.memories_map(carol) == []
    assert [m["id"] for m in any_store.export_memories(carol)[0]] == [new]
    assert error_code(any_store.get_memory, carol, separated["own"]) == 403


def test_archived_memory_is_read_only_but_deletable(any_store, client, separated) -> None:
    alice, own = separated["alice"], separated["own"]
    headers = auth(any_store, alice)
    detail = client.get(f"/memories/{own}", headers=headers).json()
    assert detail["archived"] is True
    comment_id = detail["comments"][0]["id"]
    media = [{"storage_path": f"memories/{alice}/x.jpg", "media_type": "photo"}]

    for response in (
        client.patch(f"/memories/{own}", json={"text": "değişti"}, headers=headers),
        client.post(f"/memories/{own}/comments", json={"body": "yeni"}, headers=headers),
        client.delete(f"/memories/{own}/comments/{comment_id}", headers=headers),
        client.post(f"/memories/{own}/media", json={"media": media}, headers=headers),
        client.delete(f"/memories/{own}/media/{own}", headers=headers),
    ):
        assert response.status_code == 409, response.text
        assert response.json()["detail"] == (
            "Bu anı eski bağlantına ait. Yalnız görüntüleyebilir ve silebilirsin."
        )

    assert client.delete(f"/memories/{separated['other']}", headers=headers).status_code == 404
    assert _visible(any_store, separated["bob"]) == {separated["other"]}
    assert client.delete(f"/memories/{own}", headers=headers).status_code == 204
    assert _visible(any_store, alice) == set()


@pytest.fixture
def proven_goal(any_store) -> dict[str, str]:
    """Alice'in fotoğraflı anısı, çiftin tamamlanmış hedefinin kanıtı."""
    alice, bob = make_user(any_store, "Alice"), make_user(any_store, "Bob")
    couple_id = pair(any_store, alice, bob)
    photo = {"storage_path": f"memories/{couple_id}/{uuid4()}-a.jpg", "media_type": "photo"}
    memory = any_store.create_memory(alice, {"media": [photo]})["id"]
    goal = any_store.create_bucket_item(alice, {"type": "place", "title": "Kapadokya"})["id"]
    any_store.complete_bucket_item(alice, goal, memory)
    return {"alice": alice, "bob": bob, "memory": memory, "goal": goal}


def test_proof_memory_of_an_active_couple_is_protected(any_store, proven_goal) -> None:
    with pytest.raises(HTTPException) as exc:
        any_store.delete_memory(proven_goal["alice"], proven_goal["memory"])
    assert (exc.value.status_code, exc.value.detail) == (
        409,
        "Bu anı bir hedefin kanıtı. Önce hedefi geri al.",
    )
    assert any_store.get_memory(proven_goal["bob"], proven_goal["memory"])
    assert [item["status"] for item in any_store.list_bucket_items(proven_goal["bob"])] == ["completed"]


def test_archived_proof_memory_can_be_deleted_and_reopens_the_goal(any_store, proven_goal) -> None:
    alice, bob = proven_goal["alice"], proven_goal["bob"]
    any_store.update_couple(alice, {"status": "archived"})
    assert any_store.delete_memory(alice, proven_goal["memory"]) is True
    assert _visible(any_store, alice) == set()

    any_store.create_restore_request(alice)
    accept(any_store, bob)
    [goal] = any_store.list_bucket_items(bob)
    assert (goal["id"], goal["status"], goal["proof_memory_id"]) == (proven_goal["goal"], "planned", None)


def test_goal_survives_when_the_couple_reopens_during_the_deletion(db_store) -> None:
    """Silme kilidi beklerken bağlantı açılırsa anı artık ortaktır: kanıt korunur."""
    alice, bob = make_user(db_store, "Alice"), make_user(db_store, "Bob")
    couple_id = pair(db_store, alice, bob)
    photo = {"storage_path": f"memories/{couple_id}/{uuid4()}-a.jpg", "media_type": "photo"}
    memory = db_store.create_memory(alice, {"media": [photo]})["id"]
    goal = db_store.create_bucket_item(alice, {"type": "place", "title": "Kapadokya"})["id"]
    db_store.complete_bucket_item(alice, goal, memory)
    db_store.update_couple(alice, {"status": "archived"})
    db_store.create_restore_request(alice)

    waiting = sql.SQL(
        "select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'"
    )
    with ThreadPoolExecutor(1) as pool:
        with db_store.db.transaction():
            accept(db_store, bob)
            deletion = pool.submit(error_code, db_store.delete_memory, alice, memory)
            deadline = time.monotonic() + 10
            while not db_store.db.fetch_value(waiting):
                assert time.monotonic() < deadline, "silme kilide ulaşmadı"
                time.sleep(0.02)
                db_store.db.fetch_value(sql.SQL("select 1 from pg_stat_clear_snapshot()"))
        assert deletion.result(timeout=20) == 409
    [item] = db_store.list_bucket_items(bob)
    assert (item["status"], item["proof_memory_id"]) == ("completed", memory)


def test_reopened_couple_turns_archived_memories_back_to_shared(any_store, separated) -> None:
    alice, bob = separated["alice"], separated["bob"]
    solo = any_store.create_memory(alice, {"text": "ayrılık dönemi"})["id"]
    any_store.create_restore_request(alice)
    accept(any_store, bob)

    assert _visible(any_store, bob) == {separated["own"], separated["other"]}
    assert _visible(any_store, alice) == {separated["own"], separated["other"], solo}
    memory = any_store.get_memory(bob, separated["own"])
    assert (memory["archived"], len(memory["comments"])) == (False, 2)
