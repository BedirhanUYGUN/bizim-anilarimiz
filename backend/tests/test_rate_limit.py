"""Y-3 — slowapi rate limit smoke testleri.

S-005 / S-014: davet redeem (5/min) ve client-errors (60/min) endpoint'leri
brute-force / spam saldırılarına açıktır. Rate limit decorator'larının canlı
olduğunu ve limit aşımının nazik 429 ürettiğini doğrular.

Notlar:
- slowapi storage süreç-genelinde paylaşılır; her test başında `limiter.reset()`
  ile sliding-window state'i temizlenir (cross-test contamination engeli).
- TestClient varsayılan olarak `127.0.0.1` peer IP'si üretir; `X-Forwarded-For`
  vermediğimiz sürece `_client_key` aynı bucket'a yazar — istenen davranış.
- Auth dev fallback için `X-User-Id` header'ı verilir; redeem endpoint'i kodu
  store'a kadar götürür, store kodu invalid bulup 400 atar. Rate limit kontrolu
  store'dan ÖNCE çalıştığı için kodun gerçekten var olması gerekmez.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.api.rate_limit import limiter


@pytest.fixture
def app_client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    # Auth dev fallback'ı aç (X-User-Id ile kimlik geç).
    monkeypatch.setenv("AUTH_DEV_FALLBACK_ENABLED", "true")
    # Production guard'ları gevşetmek için APP_ENV=development.
    monkeypatch.setenv("APP_ENV", "development")
    # Kökteki .env dolu olsa da bellek içi depo kullanılsın.
    monkeypatch.setenv("DATABASE_URL", "")

    # Settings singleton'ı sıfırla — env değişiklikleri devreye girsin.
    from app.core.config import get_settings

    get_settings.cache_clear()

    # slowapi sliding-window state'ini temizle (önceki test çalıştırmalarından
    # kalan sayaçlar yeni teste karışmasın).
    limiter.reset()

    from app.main import create_app

    return TestClient(create_app())


def test_redeem_rate_limit_enforced(app_client: TestClient) -> None:
    """S-005 — /pair-invites/redeem 5/min limitini aştığında 429 döner."""
    payload = {"code": "AAAAAAAAAA"}  # 10 char upper alphanumeric — schema'ya uyar
    headers = {"X-User-Id": "11111111-1111-1111-1111-111111111111"}

    # İlk 5 deneme: kod geçersiz olduğu için 400 generic mesaj döner (S-005
    # enumeration maskelemesi). Rate limit içinde kalır.
    for _ in range(5):
        r = app_client.post("/pair-invites/redeem", json=payload, headers=headers)
        assert r.status_code == 400, f"beklenen 400, alınan {r.status_code}: {r.text}"

    # 6. deneme limiti aşar → 429.
    r = app_client.post("/pair-invites/redeem", json=payload, headers=headers)
    assert r.status_code == 429, f"beklenen 429, alınan {r.status_code}: {r.text}"
    detail = r.json().get("detail", "").lower()
    assert "fazla" in detail or "çok" in detail


def test_client_errors_rate_limit_enforced(app_client: TestClient) -> None:
    """S-014 — /client-errors 60/min limitini aştığında 429 döner.

    60 başarılı POST + 1 limit-aşan POST = 61 istek. Bucket sıfırlandığı için
    önceki testten kalan sayaç yok.
    """
    payload = {"source": "mobile", "message": "test client error"}

    # 60 başarılı çağrı (limit içinde). /client-errors auth gerektirmez.
    for i in range(60):
        r = app_client.post("/client-errors", json=payload)
        # Başarılı kabul edilen istek 202 Accepted.
        assert r.status_code < 400, f"istek {i}: status {r.status_code}, body {r.text}"

    # 61. çağrı limit aşımı.
    r = app_client.post("/client-errors", json=payload)
    assert r.status_code == 429, f"beklenen 429, alınan {r.status_code}: {r.text}"
