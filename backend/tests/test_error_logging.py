from __future__ import annotations

import logging

from fastapi.testclient import TestClient

from app.main import create_app
from app.services.store import InMemoryStore


def test_unhandled_api_errors_are_logged(caplog) -> None:
    app = create_app()

    @app.get("/boom")
    async def boom() -> None:
        raise RuntimeError("boom")

    with caplog.at_level(logging.ERROR, logger="app.main"):
        response = TestClient(app, raise_server_exceptions=False).get(
            "/boom",
            headers={"X-Request-ID": "test-request-id"},
        )

    assert response.status_code == 500
    assert response.headers["X-Request-ID"] == "test-request-id"
    assert response.json()["detail"] == "Internal server error."
    assert any(
        "Unhandled API error" in record.message and "GET /boom" in record.message
        and getattr(record, "request_id", None) == "test-request-id"
        for record in caplog.records
    )


def test_client_error_reports_are_logged(caplog) -> None:
    app = create_app()

    with caplog.at_level(logging.ERROR, logger="app.api.routes.observability"):
        response = TestClient(app).post(
            "/client-errors",
            json={
                "source": "mobile",
                "message": "render failed",
                "stack": "Error: render failed",
                "context": {"screen": "Feed", "token": "secret-value"},
            },
            headers={"X-Request-ID": "client-report-id"},
        )

    assert response.status_code == 202
    assert response.headers["X-Request-ID"] == "client-report-id"
    assert response.json() == {"status": "accepted"}
    assert any(
        "Client error report" in record.message
        and getattr(record, "request_id", None) == "client-report-id"
        and getattr(record, "source", None) == "mobile"
        for record in caplog.records
    )


def test_store_operation_errors_are_logged(caplog) -> None:
    store = InMemoryStore(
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

    with caplog.at_level(logging.WARNING, logger="app.observability"):
        try:
            store.get_profile("missing")
        except Exception:
            pass

    assert any(
        "Store operation failed" in record.message
        and getattr(record, "operation", None) == "InMemoryStore.get_profile"
        for record in caplog.records
    )


def test_client_error_report_rejects_oversized_context() -> None:
    """S-014: context dict 50'den fazla key veya 5KB'tan buyukse 422 doner."""
    app = create_app()
    client = TestClient(app)

    # 51 key — limit 50.
    too_many_keys = {f"key_{i}": "v" for i in range(51)}
    response = client.post(
        "/client-errors",
        json={"source": "mobile", "message": "x", "context": too_many_keys},
    )
    assert response.status_code == 422

    # Tek key ama 5KB'tan buyuk payload.
    huge_value = "a" * 6000
    response = client.post(
        "/client-errors",
        json={"source": "mobile", "message": "x", "context": {"blob": huge_value}},
    )
    assert response.status_code == 422


def test_client_error_report_accepts_bounded_context() -> None:
    """S-014: makul boyutta context kabul edilir."""
    app = create_app()
    response = TestClient(app).post(
        "/client-errors",
        json={
            "source": "mobile",
            "message": "ok",
            "context": {"screen": "Feed", "user_action": "tap"},
        },
    )
    assert response.status_code == 202
