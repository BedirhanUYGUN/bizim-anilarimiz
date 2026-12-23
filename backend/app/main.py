from __future__ import annotations

import logging
import os
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded

from app.api.rate_limit import limiter
from app.api.routes import (
    auth,
    couple,
    engagement,
    internal,
    memories,
    observability,
    profile,
    storage,
)
from app.core.config import get_settings
from app.core.observability import log_extra, new_request_id, reset_request_id, set_request_id

logger = logging.getLogger(__name__)


def request_log_extra(request: Request, **extra):
    return {
        **log_extra(**extra),
        "request_id": getattr(request.state, "request_id", None)
        or request.headers.get("X-Request-ID")
        or log_extra().get("request_id"),
    }


def _rate_limit_handler(request: Request, exc: RateLimitExceeded) -> JSONResponse:
    """S-005 / S-014: rate limit aşıldığında nazik 429 mesajı."""
    response = JSONResponse(
        status_code=429,
        content={"detail": "Çok fazla istek gönderildi. Lütfen biraz bekleyin."},
    )
    if request_id := getattr(request.state, "request_id", None) or request.headers.get("X-Request-ID"):
        response.headers["X-Request-ID"] = request_id
    return response


def create_app() -> FastAPI:
    settings = get_settings()
    # Production'da OpenAPI / Swagger UI / ReDoc kapalı (S-015): saldırı yüzeyini
    # daralt, route şemasını dışa açma. Dev'de varsayılan davranışı koru.
    app_kwargs: dict[str, object] = {"title": settings.app_name, "version": "0.1.0"}
    if settings.is_production:
        app_kwargs.update({"docs_url": None, "redoc_url": None, "openapi_url": None})

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        # F6 — Dev auth fallback aktifse net bir uyarı logu üret. Production'da
        # Settings._validate_production_settings zaten RuntimeError atıyor; bu
        # uyarı staging/dev için operatöre görünür yapar.
        if settings.auth_dev_fallback_enabled:
            logger.warning(
                "AUTH_DEV_FALLBACK_ENABLED is true. Backend accepts X-User-Id "
                "headers and bypasses access token verification. "
                "MUST be false in production (APP_ENV=production)."
            )
        yield

    app_kwargs["lifespan"] = lifespan
    app = FastAPI(**app_kwargs)
    # S-005 / S-014: limiter app.state'e bağlanır; route decorator'ları bunu
    # `request.app.state.limiter` üzerinden çözer.
    app.state.limiter = limiter
    app.add_exception_handler(RateLimitExceeded, _rate_limit_handler)
    # CORS hardening (S-004): wildcard fallback yok. cors_origins boşsa middleware
    # boş allow_origins ile takılı kalır → preflight reddedilir. Production'da
    # Settings._validate_production_settings boş listeyi zaten engelliyor.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def request_context_middleware(request: Request, call_next):
        request_id = request.headers.get("X-Request-ID") or new_request_id()
        request.state.request_id = request_id
        token = set_request_id(request_id)
        started = time.perf_counter()
        try:
            response = await call_next(request)
        finally:
            duration_ms = round((time.perf_counter() - started) * 1000, 2)
            logger.info(
                "API request completed %s %s",
                request.method,
                request.url.path,
                extra=log_extra(method=request.method, path=request.url.path, duration_ms=duration_ms),
            )
            reset_request_id(token)
        response.headers["X-Request-ID"] = request_id
        return response

    @app.get("/health")
    async def healthcheck() -> dict[str, str]:
        # S-020: Public /health sadece status doner. `app_env` recon yardimi
        # olusturmasin diye disari sizdirilmaz; environment bilgisi log'lar
        # ve authenticated debug uclari uzerinden zaten erisilebilir.
        return {"status": "ok"}

    @app.get("/health/version")
    async def version() -> dict[str, str]:
        """Calisan surumun commit'i. CI, deploy'un gercekten dondugunu bununla dogrular.

        Commit SHA gizli bilgi degil (depo zaten GitHub'da); yayilan surumu
        disaridan dogrulayabilmek operasyonel olarak daha degerli.
        """
        return {"commit": os.getenv("GIT_COMMIT", "unknown")}

    @app.exception_handler(HTTPException)
    async def http_exception_handler(request: Request, exc: HTTPException) -> JSONResponse:
        logger.warning(
            "API error %s %s status=%s detail=%s",
            request.method,
            request.url.path,
            exc.status_code,
            exc.detail,
            extra=request_log_extra(request, method=request.method, path=request.url.path, status_code=exc.status_code),
        )
        response = JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
        if request_id := getattr(request.state, "request_id", None) or request.headers.get("X-Request-ID"):
            response.headers["X-Request-ID"] = request_id
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
        # Pydantic'in `input` ve `ctx` alanları istemcinin yazdığı değeri (parola
        # dahil) taşır: ne loga ne yanıta girer.
        errors = exc.errors()
        logger.warning(
            "API validation error %s %s count=%s errors=%s",
            request.method,
            request.url.path,
            len(errors),
            [{"loc": error["loc"], "type": error["type"]} for error in errors],
            extra=request_log_extra(request, method=request.method, path=request.url.path, status_code=422),
        )
        response = JSONResponse(
            status_code=422,
            content={"detail": [{key: error[key] for key in ("loc", "msg", "type")} for error in errors]},
        )
        if request_id := getattr(request.state, "request_id", None) or request.headers.get("X-Request-ID"):
            response.headers["X-Request-ID"] = request_id
        return response

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        logger.exception(
            "Unhandled API error %s %s",
            request.method,
            request.url.path,
            exc_info=exc,
            extra=request_log_extra(request, method=request.method, path=request.url.path, status_code=500),
        )
        response = JSONResponse(status_code=500, content={"detail": "Internal server error."})
        if request_id := getattr(request.state, "request_id", None) or request.headers.get("X-Request-ID"):
            response.headers["X-Request-ID"] = request_id
        return response

    app.include_router(auth.router)
    app.include_router(profile.router)
    app.include_router(couple.router)
    app.include_router(memories.router)
    app.include_router(engagement.router)
    app.include_router(internal.router)
    app.include_router(storage.router)
    app.include_router(observability.router)
    return app


app = create_app()
