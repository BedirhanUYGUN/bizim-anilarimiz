from __future__ import annotations


def test_dispatch_notifications_job_runs_pending_dispatch(monkeypatch, capsys) -> None:
    from app.jobs import dispatch_notifications as job_module

    fake_store = object()
    captured: dict[str, object] = {}

    def fake_get_store():
        return fake_store

    def fake_dispatch(store, *, limit: int):
        captured["store"] = store
        captured["limit"] = limit
        return 3

    monkeypatch.setattr(job_module, "get_store", fake_get_store)
    monkeypatch.setattr(job_module, "dispatch_pending_notifications", fake_dispatch)

    exit_code = job_module.main(["--limit", "25"])

    assert exit_code == 0
    assert captured == {"store": fake_store, "limit": 25}
    assert capsys.readouterr().out.strip() == "Dispatched 3 pending notifications."
