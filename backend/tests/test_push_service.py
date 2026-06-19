from __future__ import annotations

from typing import Any

from app.services.push import PushResult, PushService


class _FakeResponse:
    def __init__(self, *, status_code: int = 200, json_body: Any = None, text: str = "") -> None:
        self.status_code = status_code
        self._json_body = json_body
        self.text = text

    @property
    def is_success(self) -> bool:
        return 200 <= self.status_code < 300

    def json(self) -> Any:
        if self._json_body is None:
            raise ValueError("no json")
        return self._json_body


def _service_with_response(response: _FakeResponse | Exception) -> PushService:
    service = PushService()

    def fake_post(url: str, json: Any = None):  # noqa: A002 - mirrors httpx signature
        if isinstance(response, Exception):
            raise response
        return response

    service.client.post = fake_post  # type: ignore[assignment]
    return service


def test_send_empty_tokens_returns_empty_result() -> None:
    service = PushService()
    result = service.send([], "t", "b")
    assert result == PushResult()
    assert result.delivered is True  # vacuous: nothing to deliver, no retry


def test_send_all_ok_counts_accepted() -> None:
    response = _FakeResponse(json_body={"data": [{"status": "ok"}, {"status": "ok"}]})
    service = _service_with_response(response)

    result = service.send(["tok1", "tok2"], "title", "body")

    assert result.accepted == 2
    assert result.invalid_tokens == []
    assert result.transient_error is False
    assert result.delivered is True


def test_send_device_not_registered_marks_token_invalid() -> None:
    response = _FakeResponse(
        json_body={
            "data": [
                {"status": "ok"},
                {
                    "status": "error",
                    "message": "device not registered",
                    "details": {"error": "DeviceNotRegistered"},
                },
            ]
        }
    )
    service = _service_with_response(response)

    result = service.send(["good-token", "dead-token"], "title", "body")

    assert result.accepted == 1
    assert result.invalid_tokens == ["dead-token"]
    # Kalıcı hata geçici sayılmaz → bildirim delivered (retry yok).
    assert result.transient_error is False
    assert result.delivered is True


def test_send_transient_ticket_error_flags_retry() -> None:
    response = _FakeResponse(
        json_body={
            "data": [
                {
                    "status": "error",
                    "message": "rate limited",
                    "details": {"error": "MessageRateExceeded"},
                }
            ]
        }
    )
    service = _service_with_response(response)

    result = service.send(["tok"], "title", "body")

    assert result.accepted == 0
    assert result.invalid_tokens == []
    assert result.transient_error is True
    # Hiç kabul yok + geçici hata → retry'e bırak.
    assert result.delivered is False


def test_send_http_5xx_is_transient() -> None:
    response = _FakeResponse(status_code=502, text="bad gateway")
    service = _service_with_response(response)

    result = service.send(["tok"], "title", "body")

    assert result.transient_error is True
    assert result.delivered is False


def test_send_network_exception_is_transient() -> None:
    service = _service_with_response(RuntimeError("connection reset"))

    result = service.send(["tok"], "title", "body")

    assert result.transient_error is True
    assert result.accepted == 0
    assert result.delivered is False
