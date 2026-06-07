from __future__ import annotations

import logging
from functools import lru_cache
from typing import Any

import jwt
from fastapi import HTTPException, status
from jwt import ExpiredSignatureError, InvalidTokenError, PyJWKClient
from jwt.exceptions import PyJWKClientError

from app.core.config import get_settings

logger = logging.getLogger(__name__)

# Supabase access token'ları için desteklenen imza algoritmaları:
# - ES256: yeni projeler (asimetrik, JWKS endpoint'i üzerinden public key)
# - HS256: legacy projeler (simetrik, SUPABASE_JWT_SECRET ile)
# Diğer tüm algoritmalar (none dahil) reddedilir.
_JWKS_CACHE_LIFESPAN_SECONDS = 300


def _invalid_token_error() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Geçersiz oturum jetonu.",
    )


def extract_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authorization header must use Bearer token format.",
        )
    return parts[1]


def _decode_token(
    token: str,
    key: Any,
    *,
    algorithms: list[str],
    issuer: str | None,
) -> dict[str, Any]:
    """JWT'yi verilen anahtar ve algoritma seti ile doğrula.

    'sub' (kullanıcı id) ve 'exp' (son kullanma) zorunludur; expired token 401 verir.
    ``issuer`` verilirse `iss` claim'i de doğrulanır ve zorunlu (`require`) kabul edilir.
    """
    required_claims = ["sub", "exp"]
    decode_kwargs: dict[str, Any] = {
        "algorithms": algorithms,
        # Supabase Auth issues tokens with aud="authenticated" by default; we
        # explicitly accept that audience to keep verification strict without
        # rejecting valid project tokens.
        "audience": "authenticated",
    }
    if issuer:
        decode_kwargs["issuer"] = issuer
        required_claims.append("iss")
    decode_kwargs["options"] = {"verify_exp": True, "require": required_claims}
    try:
        payload: dict[str, Any] = jwt.decode(token, key, **decode_kwargs)
    except ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Oturum süresi doldu. Lütfen tekrar giriş yap.",
        ) from exc
    except InvalidTokenError as exc:
        raise _invalid_token_error() from exc
    return payload


def verify_jwt(token: str, secret: str, *, issuer: str | None = None) -> dict[str, Any]:
    """Supabase HS256 JWT'sini yerel olarak doğrula (legacy shared-secret yolu).

    Supabase /auth/v1/user round-trip'i yerine secret ile imza doğrulaması yapılır.
    'sub' (kullanıcı id) ve 'exp' (son kullanma) zorunludur; expired token 401 verir.

    ``issuer`` parametresi verilirse, token'ın `iss` claim'i de doğrulanır ve
    `iss` zorunlu (`require`) kabul edilir. Production'da bu Supabase projesinin
    `<SUPABASE_URL>/auth/v1` değeridir; başka projeye/issuer'a ait token'lar
    reddedilir.
    """
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="JWT secret is not configured.",
        )
    return _decode_token(token, secret, algorithms=["HS256"], issuer=issuer)


@lru_cache(maxsize=4)
def _get_jwk_client(jwks_url: str) -> PyJWKClient:
    """JWKS endpoint'i için cache'li PyJWKClient döndür.

    PyJWKClient JWK set'ini ``lifespan`` süresi boyunca bellekte tutar; böylece
    her istek için JWKS endpoint'ine network round-trip yapılmaz. ``cache_keys``
    ile çözülen imza anahtarları da ayrıca cache'lenir.
    """
    # PyJWKClient default timeout'u 30s — cache miss'te isteği gereksiz uzun
    # bloke eder. Diğer Supabase HTTP çağrılarıyla tutarlılık için
    # SUPABASE_TIMEOUT_SECONDS kullanılır; settings process boyunca sabit
    # olduğundan URL ile keylenen lru_cache doğruluğu bozulmaz.
    timeout = get_settings().supabase_timeout_seconds
    return PyJWKClient(jwks_url, cache_keys=True, lifespan=_JWKS_CACHE_LIFESPAN_SECONDS, timeout=timeout)


def _verify_with_jwks(token: str, settings: Any, issuer: str | None) -> dict[str, Any]:
    """ES256 token'ı Supabase projesinin JWKS endpoint'i üzerinden doğrula."""
    base = (getattr(settings, "supabase_url", "") or "").rstrip("/")
    if not base:
        logger.warning("SUPABASE_URL tanımlı değil; ES256 token JWKS ile doğrulanamıyor.")
        raise _invalid_token_error()
    jwks_url = f"{base}/auth/v1/.well-known/jwks.json"
    try:
        signing_key = _get_jwk_client(jwks_url).get_signing_key_from_jwt(token)
    except (PyJWKClientError, InvalidTokenError) as exc:
        # InvalidTokenError: header geçerli ES256 olsa bile payload bozuk olabilir
        # (örn. base64 geçerli ama JSON değil → DecodeError). Yakalanmazsa 500'e
        # dönüşür; her durumda 401 dönmeli.
        logger.warning("JWKS imza anahtarı alınamadı (%s): %s", jwks_url, exc)
        raise _invalid_token_error() from exc
    return _decode_token(token, signing_key.key, algorithms=["ES256"], issuer=issuer)


def verify_supabase_jwt(token: str, settings: Any) -> dict[str, Any]:
    """Supabase access token'ını header'daki algoritmaya göre doğrula.

    - ES256 → proje JWKS endpoint'i (`/auth/v1/.well-known/jwks.json`) ile
      asimetrik doğrulama (yeni Supabase imzalama anahtarları).
    - HS256 → `SUPABASE_JWT_SECRET` ile simetrik doğrulama (legacy projeler).
    - Diğer algoritmalar reddedilir.
    """
    try:
        header = jwt.get_unverified_header(token)
    except InvalidTokenError as exc:
        raise _invalid_token_error() from exc
    alg = header.get("alg")
    issuer = expected_jwt_issuer(settings)
    if alg == "ES256":
        return _verify_with_jwks(token, settings, issuer)
    if alg == "HS256":
        secret = getattr(settings, "supabase_jwt_secret", "") or ""
        if not secret:
            logger.warning("HS256 token alındı ancak SUPABASE_JWT_SECRET tanımlı değil.")
            raise _invalid_token_error()
        return _decode_token(token, secret, algorithms=["HS256"], issuer=issuer)
    logger.warning("Desteklenmeyen JWT algoritması reddedildi: %s", alg)
    raise _invalid_token_error()


def jwt_verification_configured(settings: Any) -> bool:
    """Token doğrulaması için en az bir yol yapılandırılmış mı?

    JWKS yolu için `SUPABASE_URL`, legacy HS256 yolu için `SUPABASE_JWT_SECRET`
    yeterlidir. İkisi de boşsa (saf dev/test ortamı) bearer token doğrulanamaz
    ve dev fallback devreye girebilir.
    """
    return bool(
        getattr(settings, "supabase_url", "") or getattr(settings, "supabase_jwt_secret", "")
    )


def expected_jwt_issuer(settings: Any) -> str | None:
    """Settings'ten beklenen JWT issuer URL'ini hesapla.

    Supabase JWT'leri `iss` claim'ini `<SUPABASE_URL>/auth/v1` formatında üretir.
    `SUPABASE_URL` boşsa (dev/test) issuer doğrulaması atlanır.
    """
    base = (getattr(settings, "supabase_url", "") or "").rstrip("/")
    if not base:
        return None
    return f"{base}/auth/v1"


def resolve_current_user_id(
    authorization: str | None,
    x_user_id: str | None,
) -> str:
    settings = get_settings()
    access_token = extract_bearer_token(authorization)

    if access_token:
        # Doğrulama yapılandırılmışsa (JWKS için SUPABASE_URL veya legacy HS256
        # secret) token yerel/JWKS ile doğrulanır. Production'da Settings
        # doğrulaması SUPABASE_URL'i garanti eder.
        if jwt_verification_configured(settings):
            payload = verify_supabase_jwt(access_token, settings)
            sub = payload.get("sub")
            if not sub:
                raise _invalid_token_error()
            return str(sub)
        # Dev fallback yolu: doğrulama yapılandırılmamış ama dev mode + X-User-Id verilmiş.
        if settings.auth_dev_fallback_enabled and x_user_id:
            return x_user_id
        raise _invalid_token_error()

    if settings.auth_dev_fallback_enabled and x_user_id:
        return x_user_id

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Provide a valid Supabase Bearer token.",
    )
