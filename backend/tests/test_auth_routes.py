from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi.testclient import TestClient

from app.api.deps import get_data_store
from app.main import create_app


class RecordingStore:
    def __init__(self) -> None:
        self.user_id: Any = None

    def ensure_profile(
        self, user_id: str, email: str | None = None, full_name: str | None = None
    ) -> dict[str, Any]:
        self.user_id = user_id
        return {
            "id": user_id,
            "email": email,
            "full_name": full_name,
            "created_at": datetime.now(timezone.utc),
        }


def test_supabase_session_payload_user_id_is_passed_to_store_as_string() -> None:
    store = RecordingStore()
    app = create_app()
    app.dependency_overrides[get_data_store] = lambda: store
    client = TestClient(app)

    user_id = "11111111-1111-4111-8111-111111111111"
    response = client.post(
        "/auth/session/supabase",
        json={
            "user_id": user_id,
            "email": "alice@example.com",
            "full_name": "Alice",
        },
    )

    assert response.status_code == 200
    assert store.user_id == user_id
    assert isinstance(store.user_id, str)
