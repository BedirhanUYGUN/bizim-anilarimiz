from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import Field, field_validator

from app.schemas.common import APIModel

# S-014: context payload boyut limitleri. Auth gerektirmeyen /client-errors
# endpointi log shipper bombasina (dict size sinirsiz) donusebilir. Pydantic
# katmaninda key sayisi + serialize edilmis boyut sertlestirilir; rate limiter
# (60/dakika) bunun ustune gelir.
_MAX_CONTEXT_KEYS = 50
_MAX_CONTEXT_BYTES = 5 * 1024  # 5 KB


class ClientErrorReport(APIModel):
    source: Literal["mobile", "web"]
    message: str = Field(..., min_length=1, max_length=1000)
    stack: str | None = Field(default=None, max_length=6000)
    context: dict[str, Any] = Field(default_factory=dict)

    @field_validator("context")
    @classmethod
    def _bound_context_size(cls, value: dict[str, Any]) -> dict[str, Any]:
        if len(value) > _MAX_CONTEXT_KEYS:
            raise ValueError(
                f"Cok fazla context alani (en fazla {_MAX_CONTEXT_KEYS})."
            )
        try:
            serialized = json.dumps(value, default=str, ensure_ascii=False)
        except (TypeError, ValueError) as exc:
            raise ValueError("context JSON serilestirilemedi.") from exc
        if len(serialized.encode("utf-8")) > _MAX_CONTEXT_BYTES:
            raise ValueError(
                f"context payload cok buyuk (en fazla {_MAX_CONTEXT_BYTES} bayt)."
            )
        return value


class ClientErrorReportResponse(APIModel):
    status: Literal["accepted"]
