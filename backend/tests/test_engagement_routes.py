from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import create_app


def test_daily_question_routes_are_removed() -> None:
    client = TestClient(create_app())

    assert client.get("/daily-question/today").status_code == 404
    assert client.post("/daily-question/example/answer", json={"answer": "x"}).status_code == 404
    assert client.get("/daily-question/example/results").status_code == 404
