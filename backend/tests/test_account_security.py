"""Oturum sürümü, doğrulanmış e-postayla davet bulma ve log gizliliği."""

from __future__ import annotations

import logging
from datetime import timedelta

import pytest
from conftest import PASSWORD, RecordingMailer, auth, error_code, make_user
from fastapi import HTTPException
from psycopg import sql

from app.services.auth import generate_opaque_token, hash_opaque_token, utcnow

NEW_PASSWORD = "yepyeni-sifrem-42"


def _login(client, store, user_id: str, password: str = PASSWORD) -> dict:
    response = client.post(
        "/auth/login", json={"email": store.get_user_by_id(user_id)["email"], "password": password}
    )
    assert response.status_code == 200, response.text
    return response.json()


def _bearer(session: dict) -> dict[str, str]:
    return {"Authorization": f"Bearer {session['access_token']}"}


def _email_token(store, user_id: str, purpose: str) -> str:
    token = generate_opaque_token()
    store.create_email_token(user_id, purpose, hash_opaque_token(token), utcnow() + timedelta(hours=1))
    return token


# --- C. Oturum sürümü -------------------------------------------------------


def test_password_change_drops_every_device_immediately(any_store, client) -> None:
    user_id = make_user(any_store, "Alice")
    phone, tablet = _login(client, any_store, user_id), _login(client, any_store, user_id)
    assert client.get("/me", headers=_bearer(tablet)).status_code == 200

    changed = client.post(
        "/auth/change-password",
        json={"current_password": PASSWORD, "new_password": NEW_PASSWORD},
        headers=_bearer(phone),
    )
    assert changed.status_code == 200, changed.text
    for session in (phone, tablet):
        assert client.get("/me", headers=_bearer(session)).status_code == 401
        assert client.post("/auth/refresh", json={"refresh_token": session["refresh_token"]}).status_code == 401
    assert client.get("/me", headers=_bearer(_login(client, any_store, user_id, NEW_PASSWORD))).status_code == 200


def test_wrong_current_password_keeps_the_session(any_store, client) -> None:
    """Yazım hatası oturum kaybı değildir: 401 dönseydi uygulama kullanıcıyı atardı."""
    user_id = make_user(any_store, "Alice")
    session = _login(client, any_store, user_id)
    body = {"current_password": "yanlis-sifre", "new_password": NEW_PASSWORD}
    before = any_store.get_user_by_id(user_id)
    password_hash, session_version = before["password_hash"], before["session_version"]

    wrong = client.post("/auth/change-password", json=body, headers=_bearer(session))
    assert (wrong.status_code, wrong.json()["detail"]) == (400, "Mevcut şifre hatalı.")
    after = any_store.get_user_by_id(user_id)
    assert (after["password_hash"], after["session_version"]) == (password_hash, session_version)
    assert client.get("/me", headers=_bearer(session)).status_code == 200

    # Gerçekten geçersiz oturum aynı uçta 401 kalır.
    any_store.revoke_user_refresh_tokens(user_id)
    assert client.post("/auth/change-password", json=body, headers=_bearer(session)).status_code == 401


def test_password_reset_drops_access_tokens(any_store, client) -> None:
    user_id = make_user(any_store, "Alice")
    session = _login(client, any_store, user_id)
    token = _email_token(any_store, user_id, "password_reset")
    assert client.post("/auth/reset-password", json={"token": token, "password": NEW_PASSWORD}).status_code == 200
    assert client.get("/me", headers=_bearer(session)).status_code == 401


def test_reused_refresh_token_drops_access_tokens(any_store, client) -> None:
    session = _login(client, any_store, make_user(any_store, "Alice"))
    rotated = client.post("/auth/refresh", json={"refresh_token": session["refresh_token"]}).json()
    assert client.get("/me", headers=_bearer(rotated)).status_code == 200
    assert client.post("/auth/refresh", json={"refresh_token": session["refresh_token"]}).status_code == 401
    assert client.get("/me", headers=_bearer(rotated)).status_code == 401


def test_account_claim_drops_old_sessions_and_returns_a_working_one(any_store, client) -> None:
    user_id = make_user(any_store, "Alice")
    old = _login(client, any_store, user_id)
    any_store.update_user(user_id, {"password_set_at": None})
    token = _email_token(any_store, user_id, "account_claim")
    claimed = client.post("/auth/claim/complete", json={"claim_token": token, "password": NEW_PASSWORD})
    assert claimed.status_code == 200, claimed.text
    assert client.get("/me", headers=_bearer(old)).status_code == 401
    assert client.get("/me", headers=_bearer(claimed.json())).status_code == 200


def test_login_racing_a_password_change_leaves_no_session(any_store) -> None:
    """Eski parola doğrulandıktan sonra sürüm artmışsa yeni oturum yazılmaz."""
    user_id = make_user(any_store, "Alice")
    seen_version = any_store.get_user_by_id(user_id)["session_version"]
    any_store.revoke_user_refresh_tokens(user_id)
    token_hash = hash_opaque_token(generate_opaque_token())
    code = error_code(
        any_store.create_refresh_token,
        user_id,
        token_hash,
        utcnow() + timedelta(days=1),
        session_version=seen_version,
    )
    assert code == 401
    assert any_store.get_refresh_token(token_hash) is None


def test_deleted_or_disabled_account_token_is_rejected(any_store, client) -> None:
    disabled, deleted = make_user(any_store, "Alice"), make_user(any_store, "Bob")
    headers = [auth(any_store, disabled), auth(any_store, deleted)]
    any_store.update_user(disabled, {"disabled_at": utcnow()})
    any_store.delete_account(deleted)
    assert [client.get("/me", headers=h).status_code for h in headers] == [401, 401]


def test_register_without_jwt_secret_leaves_no_half_account(any_store, client, monkeypatch) -> None:
    from app.core.config import get_settings

    monkeypatch.setenv("JWT_SECRET", "")
    get_settings.cache_clear()
    email = f"yarim-{generate_opaque_token()[:8].lower()}@example.com"
    response = client.post("/auth/register", json={"email": email, "password": PASSWORD, "full_name": "Yarım"})
    assert response.status_code == 500
    assert any_store.get_user_by_email(email) is None


# --- B. Davet bulma ---------------------------------------------------------


def test_recover_requires_verified_email(any_store, client) -> None:
    alice, bob = make_user(any_store, "Alice"), make_user(any_store, "Bob")
    email = any_store.get_user_by_id(bob)["email"]
    code = any_store.create_pair_invite(alice, email)["code"]
    headers = auth(any_store, bob)

    blocked = client.post("/pair-invites/recover", json={"email": email}, headers=headers)
    assert blocked.status_code == 403
    assert blocked.json()["detail"] == "Davetini e-postayla bulmak için önce e-posta adresini doğrula."

    any_store.update_user(bob, {"email_verified_at": utcnow()})
    foreign = client.post("/pair-invites/recover", json={"email": "baska@example.com"}, headers=headers)
    assert foreign.status_code == 403
    found = client.post("/pair-invites/recover", json={"email": email.upper()}, headers=headers)
    assert (found.status_code, found.json()["code"]) == (200, code)

    for _ in range(2):
        client.post("/pair-invites/recover", json={"email": email}, headers=headers)
    assert client.post("/pair-invites/recover", json={"email": email}, headers=headers).status_code == 429


def test_resend_verification(any_store, client, mailer: RecordingMailer) -> None:
    user_id = make_user(any_store, "Alice")
    headers = auth(any_store, user_id)
    assert client.post("/auth/resend-verification").status_code == 401

    first = client.post("/auth/resend-verification", headers=headers)
    assert first.status_code == 200
    assert [message["to"] for message in mailer.sent] == [any_store.get_user_by_id(user_id)["email"]]

    any_store.update_user(user_id, {"email_verified_at": utcnow()})
    second = client.post("/auth/resend-verification", headers=headers)
    assert (second.status_code, set(second.json())) == (200, set(first.json()))
    assert len(mailer.sent) == 1


def test_resend_verification_is_rate_limited(any_store, client) -> None:
    headers = auth(any_store, make_user(any_store, "Alice"))
    codes = [client.post("/auth/resend-verification", headers=headers).status_code for _ in range(4)]
    assert codes == [200, 200, 200, 429]


# --- D. Doğrulama hatası günlüğü --------------------------------------------


@pytest.mark.parametrize(
    "body",
    [
        {"email": "ayse@example.com", "password": "GIZLI1", "full_name": "Ayşe"},
        {"password": "GIZLI1-uzun-parola"},
    ],
    ids=["kisa-parola", "eksik-alan"],
)
def test_validation_error_never_exposes_the_input(any_store, client, caplog, body: dict) -> None:
    with caplog.at_level(logging.DEBUG):
        response = client.post("/auth/register", json=body)
    assert response.status_code == 422
    assert "GIZLI1" not in response.text
    assert "GIZLI1" not in caplog.text
    assert "count=" in caplog.text
    assert response.json()["detail"]
    assert all(set(item) == {"loc", "msg", "type"} for item in response.json()["detail"])


def test_database_message_reaches_neither_the_user_nor_the_log(db_store, caplog) -> None:
    email = f"gizli-{generate_opaque_token()[:8].lower()}@example.com"
    db_store._insert_one("users", {"email": email, "password_hash": "x"})
    secret = f"gizli-{generate_opaque_token()[:8]}"
    failures = {
        409: lambda: db_store._insert_one("users", {"email": email, "password_hash": "x"}),
        400: lambda: db_store._get_one("users", filters={"id": secret}),
        500: lambda: db_store.db.fetch_all(sql.SQL("select {}").format(sql.Identifier(secret))),
    }
    for status, fail in failures.items():
        caplog.clear()
        with pytest.raises(HTTPException) as exc:
            fail()
        assert exc.value.status_code == status
        for text in (exc.value.detail, caplog.text):
            assert email not in text and secret not in text
        assert not any(word in exc.value.detail for word in ("violates", "invalid", "exist"))
        assert "database_error type=" in caplog.text and "sqlstate=" in caplog.text
