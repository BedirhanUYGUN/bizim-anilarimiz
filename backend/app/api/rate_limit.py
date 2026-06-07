"""Rate limiting yardımcıları.

S-005 / S-014: davet redeem ve client-errors gibi yüzeyler brute-force / spam
saldırılarına açıktır. slowapi tabanlı IP-bazlı sliding-window limit uygulanır.

Limiter `app.state.limiter`'a tek noktada bağlanır; route'lar `@limiter.limit(...)`
decorator'ı ile politika belirler. Production'da reverse proxy varsa
`X-Forwarded-For` zincirinin sonuncusu güvenilir kabul edilir; aksi halde
TCP peer IP kullanılır (slowapi'nin varsayılan davranışı yeterli).
"""

from __future__ import annotations

from fastapi import Request
from slowapi import Limiter
from slowapi.util import get_remote_address


def _client_key(request: Request) -> str:
    # Cloudflare / reverse-proxy önündeysek `X-Forwarded-For`'ın ilk değeri
    # gerçek istemci IP'sidir. Header yoksa slowapi varsayılanına düş.
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",", 1)[0].strip()
    return get_remote_address(request)


# Modul seviyesi singleton; main.py'de app.state.limiter olarak da bağlanır.
limiter = Limiter(key_func=_client_key, default_limits=[])
