"""Kimlik doğrulama mantığı: parola özetleme, token üretimi ve doğrulama.

Bu modül saf mantıktır — veritabanına dokunmaz. Kalıcılık `StoreProtocol`
üzerinden yapılır, HTTP sözleşmesi `app/api/routes/auth.py` içindedir.

Token modeli:
  * **access token** — kısa ömürlü, imzalı JWT (HS256). Her istekte
    `Authorization: Bearer` ile gelir. İçindeki `sv` (oturum sürümü) kullanıcı
    kaydındakiyle eşleşmezse reddedilir; şifre değişince sürüm artar.
  * **refresh token** — uzun ömürlü, rastgele üretilmiş gizli dize.
    Veritabanında yalnızca SHA-256 özeti saklanır ve her kullanımda döndürülür
    (rotation): kullanılan token iptal edilir, yerine yenisi verilir. Aynı
    token ikinci kez kullanılırsa çalınmış sayılır ve kullanıcının tüm
    oturumları kapatılır.
  * **e-posta token'ı** — doğrulama ve şifre sıfırlama bağlantıları için.
    Aynı şekilde yalnızca özeti saklanır ve tek kullanımlıktır.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt
from fastapi import HTTPException, status
from jwt import ExpiredSignatureError, InvalidTokenError

#: Uygulamanın kendi ürettiği access token'larda kullanılan imza algoritması.
JWT_ALGORITHM = "HS256"
#: `aud` claim'i. Başka bir uygulamanın token'ı yanlışlıkla kabul edilmesin.
JWT_AUDIENCE = "bizim-anilarimiz-app"
JWT_ISSUER = "bizim-anilarimiz-api"

#: bcrypt 72 bayttan uzun girdileri sessizce keser; bunu hataya çeviriyoruz ki
#: "uzun parolanın sonu önemsiz" sürprizi olmasın.
_BCRYPT_MAX_BYTES = 72
#: Parola alt sınırı; Pydantic şeması da aynı sınırı uygular.
PASSWORD_MIN_LENGTH = 8


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# Parola
# ---------------------------------------------------------------------------


def hash_password(password: str) -> str:
    """Parolayı bcrypt ile özetle.

    Supabase Auth da bcrypt kullanıyordu; bu sayede göç sırasında mevcut
    özetler olduğu gibi taşınabilir ve kullanıcılar aynı şifreyle girer.
    """
    encoded = password.encode("utf-8")
    if len(encoded) > _BCRYPT_MAX_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Parola çok uzun.",
        )
    return bcrypt.hashpw(encoded, bcrypt.gensalt()).decode("ascii")


def verify_password(password: str, password_hash: str | None) -> bool:
    """Parolayı özetle karşılaştır.

    Kullanıcı bulunamadığında da çağrılabilsin diye `password_hash` None
    olabilir: bu durumda sahte bir özetle karşılaştırma yapılır, böylece
    "kullanıcı var mı" bilgisi yanıt süresinden sızmaz.
    """
    encoded = password.encode("utf-8")[:_BCRYPT_MAX_BYTES]
    candidate = password_hash or _DUMMY_HASH
    try:
        return bcrypt.checkpw(encoded, candidate.encode("utf-8"))
    except (ValueError, TypeError):
        return False


#: Kullanıcı yokken de bcrypt maliyetini ödemek için sabit bir özet.
_DUMMY_HASH = bcrypt.hashpw(b"bizim-anilarimiz-dummy", bcrypt.gensalt()).decode("ascii")


# ---------------------------------------------------------------------------
# Opak token'lar (refresh + e-posta)
# ---------------------------------------------------------------------------


def generate_opaque_token() -> str:
    """Tahmin edilemez, URL'de taşınabilir gizli dize üret (256 bit)."""
    return secrets.token_urlsafe(32)


def hash_opaque_token(token: str) -> str:
    """Opak token'ın veritabanında saklanan özeti.

    Bu token'lar zaten yüksek entropili rastgele değerler olduğu için sözlük
    saldırısı anlamlı değil; tek yönlü SHA-256 yeterli ve hızlıdır (her istekte
    hesaplanır).
    """
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def tokens_match(token: str, stored_hash: str) -> bool:
    return hmac.compare_digest(hash_opaque_token(token), stored_hash)


# ---------------------------------------------------------------------------
# Access token (JWT)
# ---------------------------------------------------------------------------


def create_access_token(
    user_id: str, *, secret: str, ttl_minutes: int, email: str | None = None, session_version: int = 0
) -> str:
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="JWT secret is not configured.",
        )
    issued_at = utcnow()
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "iat": issued_at,
        "exp": issued_at + timedelta(minutes=ttl_minutes),
        "aud": JWT_AUDIENCE,
        "iss": JWT_ISSUER,
        "sv": session_version,
    }
    if email:
        payload["email"] = email
    return jwt.encode(payload, secret, algorithm=JWT_ALGORITHM)


def decode_access_token(token: str, *, secret: str) -> dict[str, Any]:
    """Access token'ı doğrula ve payload'ını döndür.

    `alg` başlığı istemciden gelir; yalnızca HS256 kabul edilir ve `none`
    dahil diğer tüm algoritmalar reddedilir (algorithm confusion koruması).
    """
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="JWT secret is not configured.",
        )
    try:
        return jwt.decode(
            token,
            secret,
            algorithms=[JWT_ALGORITHM],
            audience=JWT_AUDIENCE,
            issuer=JWT_ISSUER,
            options={"verify_exp": True, "require": ["sub", "exp", "iat", "aud", "iss"]},
        )
    except ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Oturum süresi doldu. Lütfen tekrar giriş yap.",
        ) from exc
    except InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Geçersiz oturum jetonu.",
        ) from exc


# ---------------------------------------------------------------------------
# E-posta normalizasyonu
# ---------------------------------------------------------------------------


def normalize_email(email: str) -> str:
    """Karşılaştırma ve saklama için e-postayı sadeleştir.

    Veritabanındaki benzersizlik indeksi `lower(email)` üzerinde olduğu için
    aynı normalizasyon burada da uygulanır.
    """
    return email.strip().lower()
