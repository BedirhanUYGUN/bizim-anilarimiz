from __future__ import annotations

import functools
import inspect
import logging
import time
from collections.abc import Callable
from contextvars import ContextVar
from typing import Any, TypeVar
from uuid import uuid4

from fastapi import HTTPException

logger = logging.getLogger("app.observability")
request_id_var: ContextVar[str | None] = ContextVar("request_id", default=None)

SENSITIVE_KEY_PARTS = ("authorization", "token", "password", "secret", "key")

F = TypeVar("F", bound=Callable[..., Any])


def new_request_id() -> str:
    return uuid4().hex


def get_request_id() -> str | None:
    return request_id_var.get()


def set_request_id(request_id: str | None):
    return request_id_var.set(request_id)


def reset_request_id(token: object) -> None:
    request_id_var.reset(token)  # type: ignore[arg-type]


def log_extra(**extra: Any) -> dict[str, Any]:
    return {"request_id": get_request_id(), **extra}


def scrub_value(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            key: "[REDACTED]" if any(part in str(key).lower() for part in SENSITIVE_KEY_PARTS) else scrub_value(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [scrub_value(item) for item in value]
    return value


def _wrap_operation(cls_name: str, method_name: str, fn: F) -> F:
    if getattr(fn, "__observability_wrapped__", False):
        return fn

    operation = f"{cls_name}.{method_name}"

    if inspect.iscoroutinefunction(fn):

        @functools.wraps(fn)
        async def async_wrapper(*args: Any, **kwargs: Any) -> Any:
            start = time.perf_counter()
            try:
                return await fn(*args, **kwargs)
            except HTTPException as exc:
                duration_ms = round((time.perf_counter() - start) * 1000, 2)
                logger.warning(
                    "Store operation failed",
                    extra=log_extra(operation=operation, duration_ms=duration_ms, status_code=exc.status_code),
                )
                raise
            except Exception:
                duration_ms = round((time.perf_counter() - start) * 1000, 2)
                logger.exception(
                    "Store operation crashed",
                    extra=log_extra(operation=operation, duration_ms=duration_ms),
                )
                raise

        async_wrapper.__observability_wrapped__ = True
        return async_wrapper  # type: ignore[return-value]

    @functools.wraps(fn)
    def sync_wrapper(*args: Any, **kwargs: Any) -> Any:
        start = time.perf_counter()
        try:
            return fn(*args, **kwargs)
        except HTTPException as exc:
            duration_ms = round((time.perf_counter() - start) * 1000, 2)
            logger.warning(
                "Store operation failed",
                extra=log_extra(operation=operation, duration_ms=duration_ms, status_code=exc.status_code),
            )
            raise
        except Exception:
            duration_ms = round((time.perf_counter() - start) * 1000, 2)
            logger.exception(
                "Store operation crashed",
                extra=log_extra(operation=operation, duration_ms=duration_ms),
            )
            raise

    sync_wrapper.__observability_wrapped__ = True
    return sync_wrapper  # type: ignore[return-value]


def trace_public_methods(cls: type[Any]) -> type[Any]:
    for name, value in list(cls.__dict__.items()):
        if name.startswith("_") or not callable(value):
            continue
        setattr(cls, name, _wrap_operation(cls.__name__, name, value))
    return cls
