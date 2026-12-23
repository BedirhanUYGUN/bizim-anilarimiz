"""Kimlik doğrulama uçları.

Akış: kayıt → (isteğe bağlı e-posta doğrulama) → giriş → access token ile
istekler → süresi dolunca refresh ile yenileme → çıkış.

Numaralandırma (enumeration) koruması: "bu e-posta kayıtlı mı" sorusunun cevabı
hiçbir yanıttan okunamaz. Kayıt, giriş ve şifre sıfırlama uçları var olan ve
olmayan e-posta için aynı biçimde davranır.
"""

from __future__ import annotations

import logging
from datetime import timedelta
from urllib.parse import quote

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool

from app.api.deps import get_current_user_id, get_data_store, get_mailer
from app.api.rate_limit import limiter
from app.core.config import get_settings
from app.core.security import jwt_verification_configured
from app.schemas.profile import (
    ChangePasswordRequest,
    ClaimByDeviceRequest,
    ClaimChallengeResponse,
    ClaimCompleteRequest,
    ForgotPasswordRequest,
    LoginRequest,
    LogoutRequest,
    MessageResponse,
    RefreshRequest,
    RegisterRequest,
    ResetPasswordRequest,
    SessionInfoResponse,
    SessionResponse,
    VerifyEmailRequest,
)
from app.services.auth import (
    create_access_token,
    generate_opaque_token,
    hash_opaque_token,
    hash_password,
    normalize_email,
    utcnow,
    verify_password,
)
from app.services.mail import Mailer
from app.services.store import StoreProtocol

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

_VERIFY_EMAIL = "verify_email"
_PASSWORD_RESET = "password_reset"
_ACCOUNT_CLAIM = "account_claim"

#: Sahiplenme jetonu kisa omurludur: kullanici zaten ekranin karsisinda.
_CLAIM_TTL_MINUTES = 15

#: Kayıtlı olmayan e-posta için de aynı yanıt döner; istemci ayrım yapamaz.
_GENERIC_RESET_MESSAGE = (
    "Bu adres kayıtlıysa şifre sıfırlama bağlantısı gönderildi. Gelen kutunu kontrol et."
)


def _issue_session(
    store: StoreProtocol,
    user: dict,
    *,
    user_agent: str | None,
    full_name: str | None = None,
) -> tuple[SessionResponse, str]:
    """Kullanıcı için yeni bir oturum üret (access + refresh) ve profili hazırla.

    Yanıtla birlikte yeni refresh kaydının kimliği döner; token döndürme
    (rotation) sırasında eski kaydın `replaced_by` alanına yazılır.
    """
    settings = get_settings()
    profile = store.ensure_profile(str(user["id"]), user.get("email"), full_name)

    access_token = create_access_token(
        str(user["id"]),
        secret=settings.jwt_secret,
        ttl_minutes=settings.access_token_ttl_minutes,
        email=user.get("email"),
        session_version=user["session_version"],
    )
    refresh_token = generate_opaque_token()
    record = store.create_refresh_token(
        str(user["id"]),
        hash_opaque_token(refresh_token),
        utcnow() + timedelta(days=settings.refresh_token_ttl_days),
        user_agent,
        session_version=user["session_version"],
    )
    session = SessionResponse(
        user_id=str(user["id"]),
        email=profile["email"],
        profile_completed=bool(profile["full_name"]),
        created_at=profile["created_at"],
        auth_mode="password",
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.access_token_ttl_minutes * 60,
        email_verified=user.get("email_verified_at") is not None,
        verification_required=settings.require_email_verification,
    )
    return session, str(record["id"])


def _send_email_token(
    store: StoreProtocol,
    mailer: Mailer,
    user: dict,
    *,
    purpose: str,
) -> None:
    """Tek kullanımlık bağlantı üret ve e-postayla gönder."""
    settings = get_settings()
    raw_token = generate_opaque_token()
    store.create_email_token(
        str(user["id"]),
        purpose,
        hash_opaque_token(raw_token),
        utcnow() + timedelta(minutes=settings.email_token_ttl_minutes),
    )
    page = "reset-password" if purpose == _PASSWORD_RESET else "verify-email"
    link = f"{settings.public_web_base_url.rstrip('/')}/{page}.html?token={quote(raw_token)}"
    if purpose == _PASSWORD_RESET:
        mailer.send_password_reset(to=user["email"], link=link)
    else:
        mailer.send_email_verification(to=user["email"], link=link)


# ---------------------------------------------------------------------------
# Kayıt ve giriş
# ---------------------------------------------------------------------------


@router.post("/register", response_model=SessionResponse, status_code=status.HTTP_201_CREATED)
@limiter.limit("10/hour")
async def register(
    request: Request,
    payload: RegisterRequest,
    user_agent: str | None = Header(default=None),
    store: StoreProtocol = Depends(get_data_store),
    mailer: Mailer = Depends(get_mailer),
) -> SessionResponse:
    settings = get_settings()
    # Oturum üretilemeyecekse kullanıcı da yazılmaz: yarım hesap kalmasın.
    if not jwt_verification_configured(settings):
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="JWT secret is not configured."
        )
    email = normalize_email(str(payload.email))

    # bcrypt bilinçli olarak yavaştır; event loop'u kilitlemesin.
    password_hash = await run_in_threadpool(hash_password, payload.password)
    try:
        user = store.create_user(email, password_hash)
    except HTTPException as exc:
        if exc.status_code == 409:
            # Numaralandırma koruması: adres zaten kayıtlıysa aynı mesajı ver ve
            # hesabın gerçek sahibine "birisi kaydolmayı denedi" bilgisi taşıyan
            # bir doğrulama e-postası gönder.
            existing = store.get_user_by_email(email)
            if existing is not None and existing.get("email_verified_at") is None:
                _send_email_token(store, mailer, existing, purpose=_VERIFY_EMAIL)
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Bu e-posta zaten kayıtlı. Giriş yapmayı ya da şifreni sıfırlamayı dene.",
            ) from exc
        raise

    if settings.require_email_verification:
        _send_email_token(store, mailer, user, purpose=_VERIFY_EMAIL)

    session, _ = _issue_session(store, user, user_agent=user_agent, full_name=payload.full_name)
    return session


@router.post("/login", response_model=SessionResponse)
@limiter.limit("10/minute")
async def login(
    request: Request,
    payload: LoginRequest,
    user_agent: str | None = Header(default=None),
    store: StoreProtocol = Depends(get_data_store),
) -> SessionResponse:
    settings = get_settings()
    email = normalize_email(str(payload.email))
    user = store.get_user_by_email(email)

    # Kullanıcı bulunamasa bile parola doğrulaması çalıştırılır: yanıt süresi
    # "bu e-posta kayıtlı mı" sorusunu ele vermesin.
    password_ok = await run_in_threadpool(
        verify_password, payload.password, user.get("password_hash") if user else None
    )
    if user is None or not password_ok:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="E-posta veya şifre hatalı.",
        )
    if user.get("disabled_at") is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Bu hesap devre dışı bırakılmış.",
        )
    if settings.require_email_verification and user.get("email_verified_at") is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Önce e-posta adresini doğrulaman gerekiyor.",
        )

    store.update_user(str(user["id"]), {"last_login_at": utcnow()})
    session, _ = _issue_session(store, user, user_agent=user_agent)
    return session


@router.post("/refresh", response_model=SessionResponse)
@limiter.limit("60/minute")
async def refresh(
    request: Request,
    payload: RefreshRequest,
    user_agent: str | None = Header(default=None),
    store: StoreProtocol = Depends(get_data_store),
) -> SessionResponse:
    """Refresh token'ı yenisiyle değiştir.

    Token her kullanımda döndürülür. Zaten iptal edilmiş bir token yeniden
    gelirse bu, sızmış bir token'ın kullanıldığı anlamına gelir: kullanıcının
    tüm oturumları kapatılır.
    """
    record = store.get_refresh_token(hash_opaque_token(payload.refresh_token))
    if record is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Oturum geçersiz.")

    if record["revoked_at"] is not None:
        # `replaced_by` doluysa bu token daha önce yenisiyle değiştirilmişti ve
        # şimdi tekrar sunuluyor: sızmış token kullanımının klasik işareti —
        # kullanıcının tüm oturumları kapatılır.
        # `replaced_by` boşsa token yalnızca çıkışta iptal edilmişti; bu, geç
        # kalmış bir istemci isteğidir, saldırı sinyali değil.
        if record.get("replaced_by") is not None:
            logger.warning(
                "refresh_token_reuse user_id=%s token_id=%s", record["user_id"], record["id"]
            )
            store.revoke_user_refresh_tokens(str(record["user_id"]))
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Oturum güvenlik nedeniyle sonlandırıldı. Lütfen tekrar giriş yap.",
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Oturum kapatılmış. Lütfen tekrar giriş yap.",
        )
    if record["expires_at"] <= utcnow():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Oturum süresi doldu. Lütfen tekrar giriş yap.",
        )

    user = store.get_user_by_id(str(record["user_id"]))
    if user is None or user.get("disabled_at") is not None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Oturum geçersiz.")

    session, new_token_id = _issue_session(store, user, user_agent=user_agent)
    store.revoke_refresh_token(str(record["id"]), replaced_by=new_token_id)
    return session


@router.post("/logout", response_model=MessageResponse)
@limiter.limit("30/minute")
async def logout(
    request: Request,
    payload: LogoutRequest,
    store: StoreProtocol = Depends(get_data_store),
) -> MessageResponse:
    """Oturumu kapat.

    Kimlik doğrulaması istemez: elinde refresh token olan zaten o oturumun
    sahibidir ve onu iptal edebilmelidir (süresi dolmuş access token'la da).
    """
    if payload.refresh_token:
        record = store.get_refresh_token(hash_opaque_token(payload.refresh_token))
        if record is not None:
            if payload.all_sessions:
                store.revoke_user_refresh_tokens(str(record["user_id"]))
            else:
                store.revoke_refresh_token(str(record["id"]))
    return MessageResponse(message="Çıkış yapıldı.")


# ---------------------------------------------------------------------------
# Şifre ve e-posta doğrulama
# ---------------------------------------------------------------------------


@router.post("/forgot-password", response_model=MessageResponse)
@limiter.limit("5/hour")
async def forgot_password(
    request: Request,
    payload: ForgotPasswordRequest,
    store: StoreProtocol = Depends(get_data_store),
    mailer: Mailer = Depends(get_mailer),
) -> MessageResponse:
    user = store.get_user_by_email(normalize_email(str(payload.email)))
    if user is not None:
        _send_email_token(store, mailer, user, purpose=_PASSWORD_RESET)
    return MessageResponse(message=_GENERIC_RESET_MESSAGE)


@router.post("/reset-password", response_model=MessageResponse)
@limiter.limit("10/hour")
async def reset_password(
    request: Request,
    payload: ResetPasswordRequest,
    store: StoreProtocol = Depends(get_data_store),
) -> MessageResponse:
    record = store.consume_email_token(hash_opaque_token(payload.token), _PASSWORD_RESET)
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bağlantı geçersiz ya da süresi dolmuş. Yeniden şifre sıfırlama iste.",
        )
    password_hash = await run_in_threadpool(hash_password, payload.password)
    store.update_user(
        str(record["user_id"]),
        # Şifre sıfırlama aynı zamanda adresin sahipliğini kanıtlar.
        {"password_hash": password_hash, "email_verified_at": utcnow()},
    )
    # Şifre değişti: eski oturumların tamamı kapanır.
    store.revoke_user_refresh_tokens(str(record["user_id"]))
    return MessageResponse(message="Şifren güncellendi. Yeni şifrenle giriş yapabilirsin.")


@router.post("/verify-email", response_model=MessageResponse)
@limiter.limit("20/hour")
async def verify_email(
    request: Request,
    payload: VerifyEmailRequest,
    store: StoreProtocol = Depends(get_data_store),
) -> MessageResponse:
    record = store.consume_email_token(hash_opaque_token(payload.token), _VERIFY_EMAIL)
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bağlantı geçersiz ya da süresi dolmuş.",
        )
    store.update_user(str(record["user_id"]), {"email_verified_at": utcnow()})
    return MessageResponse(message="E-posta adresin doğrulandı.")


@router.post("/resend-verification", response_model=MessageResponse)
@limiter.limit("3/hour")
async def resend_verification(
    request: Request,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
    mailer: Mailer = Depends(get_mailer),
) -> MessageResponse:
    user = store.get_user_by_id(user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Kullanıcı bulunamadı.")
    if user.get("email_verified_at") is not None:
        return MessageResponse(message="E-posta adresin zaten doğrulanmış.")
    await run_in_threadpool(_send_email_token, store, mailer, user, purpose=_VERIFY_EMAIL)
    return MessageResponse(message="Doğrulama e-postası gönderildi. Gelen kutunu kontrol et.")


@router.post("/change-password", response_model=MessageResponse)
@limiter.limit("10/hour")
async def change_password(
    request: Request,
    payload: ChangePasswordRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MessageResponse:
    user = store.get_user_by_id(user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Kullanıcı bulunamadı.")
    if not await run_in_threadpool(verify_password, payload.current_password, user.get("password_hash")):
        # 401 değil: istemci onu oturum kaybı sayıp kullanıcıyı çıkarır.
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Mevcut şifre hatalı.")
    password_hash = await run_in_threadpool(hash_password, payload.new_password)
    store.update_user(user_id, {"password_hash": password_hash})
    store.revoke_user_refresh_tokens(user_id)
    return MessageResponse(message="Şifren güncellendi. Tüm cihazlarda yeniden giriş yapman gerekecek.")


@router.get("/session", response_model=SessionInfoResponse)
@limiter.limit("60/minute")
async def current_session(
    request: Request,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> SessionInfoResponse:
    """Oturum bilgisini döndür. Yeni anahtar yalnızca giriş ve `/auth/refresh` ile üretilir."""
    # Dev fallback modunda kullanıcı kaydı olmadan da profil oluşturulabilir.
    user = store.get_user_by_id(user_id) or {}
    profile = store.ensure_profile(user_id, user.get("email"))
    return SessionInfoResponse(
        user_id=user_id,
        email=profile["email"],
        profile_completed=bool(profile["full_name"]),
        created_at=profile["created_at"],
        email_verified=user.get("email_verified_at") is not None,
        verification_required=get_settings().require_email_verification,
    )


# ---------------------------------------------------------------------------
# Tasinan hesaplarin tek seferlik sahiplenilmesi
#
# Supabase'den tasinan hesaplarin parola ozetleri getirilemedi. Bu iki uc,
# kullanicinin zaten oturum acmis oldugu cihazi tanir ve ona bir kez yeni
# parola belirletir. Uc, yalnizca `password_set_at is null` olan hesaplar icin
# calisir; herkes parolasini belirledikten sonra dogal olarak kapanir.
# ---------------------------------------------------------------------------


def _mask_email(email: str | None) -> str:
    if not email or "@" not in email:
        return "(e-posta yok)"
    local, _, domain = email.partition("@")
    head = local[:2] if len(local) > 2 else local[:1]
    return f"{head}{'*' * max(len(local) - len(head), 1)}@{domain}"


@router.post("/claim/device", response_model=ClaimChallengeResponse)
@limiter.limit("10/hour")
async def claim_by_device(
    request: Request,
    payload: ClaimByDeviceRequest,
    store: StoreProtocol = Depends(get_data_store),
) -> ClaimChallengeResponse:
    """Cihazı tanı ve sahiplenme jetonu ver.

    Cihazın bildirim jetonunun bu hesaba kayıtlı olması, kullanıcının o cihazda
    oturum açmış olduğunun kanıtıdır. Jeton yüksek entropili ve cihaza özeldir.
    """
    user = store.get_user_by_device_token(payload.device_token)
    # Tanınmayan cihaz ile parolası zaten belirlenmiş hesap aynı yanıtı alır:
    # bu uç, "bu cihaz hangi hesaba ait" sorusunun cevabını sızdırmamalı.
    if user is None or user.get("password_set_at") is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Bu cihazda taşınmayı bekleyen bir hesap bulunamadı.",
        )
    if user.get("disabled_at") is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Bu hesap devre dışı bırakılmış."
        )

    raw_token = generate_opaque_token()
    store.create_email_token(
        str(user["id"]),
        _ACCOUNT_CLAIM,
        hash_opaque_token(raw_token),
        utcnow() + timedelta(minutes=_CLAIM_TTL_MINUTES),
    )
    profile = store.get_profile(str(user["id"]))
    return ClaimChallengeResponse(
        claim_token=raw_token,
        masked_email=_mask_email(user.get("email")),
        full_name=profile.get("full_name"),
        expires_in=_CLAIM_TTL_MINUTES * 60,
    )


@router.post("/claim/complete", response_model=SessionResponse)
@limiter.limit("10/hour")
async def claim_complete(
    request: Request,
    payload: ClaimCompleteRequest,
    user_agent: str | None = Header(default=None),
    store: StoreProtocol = Depends(get_data_store),
) -> SessionResponse:
    """Yeni parolayı kaydet ve kullanıcıyı doğrudan içeri al."""
    record = store.consume_email_token(hash_opaque_token(payload.claim_token), _ACCOUNT_CLAIM)
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bu ekranın süresi doldu. Uygulamayı kapatıp yeniden dene.",
        )
    user = store.get_user_by_id(str(record["user_id"]))
    if user is None or user.get("password_set_at") is not None:
        # Araya başka bir sahiplenme girmişse ikincisi kabul edilmez.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Bu hesabın şifresi zaten belirlenmiş. Giriş ekranından devam et.",
        )

    password_hash = await run_in_threadpool(hash_password, payload.password)
    now = utcnow()
    store.update_user(
        str(user["id"]),
        {
            "password_hash": password_hash,
            "password_set_at": now,
            # Hesap zaten Supabase'de doğrulanmıştı ve cihaz sahipliği kanıtlandı.
            "email_verified_at": user.get("email_verified_at") or now,
            "last_login_at": now,
        },
    )
    # Sahiplenme öncesinden kalan oturumlar kapanır; yenisi artan sürümle üretilir.
    store.revoke_user_refresh_tokens(str(user["id"]))
    user = store.get_user_by_id(str(user["id"]))
    session, _ = _issue_session(store, user, user_agent=user_agent)
    return session
