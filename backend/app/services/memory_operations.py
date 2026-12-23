"""Canonical request identity shared by both memory stores."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException


def archived_memory_error() -> HTTPException:
    """Ayrılınan çiftteki anı yazarı için salt okunurdur; yalnızca silinebilir."""
    return HTTPException(
        status_code=409, detail="Bu anı eski bağlantına ait. Yalnız görüntüleyebilir ve silebilirsin."
    )


def proof_memory_error() -> HTTPException:
    return HTTPException(status_code=409, detail="Bu anı bir hedefin kanıtı. Önce hedefi geri al.")


def normalize_media(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "storage_path": item["storage_path"],
        "media_type": item["media_type"],
        "thumbnail_path": item.get("thumbnail_path") or None,
    }


def memory_request_hash(
    kind: str, user_id: str, couple_id: str | None, payload: dict[str, Any], memory_id: str | None = None
) -> str:
    body: dict[str, Any] = {"media": [normalize_media(item) for item in payload.get("media", [])]}
    if kind == "create":
        happened_at = payload.get("happened_at")
        if happened_at is not None:
            if not isinstance(happened_at, datetime):
                happened_at = datetime.fromisoformat(str(happened_at).replace("Z", "+00:00"))
            if happened_at.tzinfo is None:
                happened_at = happened_at.replace(tzinfo=timezone.utc)
            happened_at = happened_at.astimezone(timezone.utc).isoformat()
        body.update(
            text=payload.get("text") or None,
            happened_at=happened_at,
            latitude=float(payload["latitude"]) if payload.get("latitude") is not None else None,
            longitude=float(payload["longitude"]) if payload.get("longitude") is not None else None,
        )
    canonical = json.dumps(
        {"kind": kind, "actor": user_id, "couple": couple_id, "memory": memory_id, "payload": body},
        ensure_ascii=False, sort_keys=True, separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def new_memory_media(existing: list[dict[str, Any]], incoming: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_path = {item["storage_path"]: normalize_media(item) for item in existing}
    additions = []
    for item in incoming:
        normalized = normalize_media(item)
        path = normalized["storage_path"]
        if path in by_path:
            if by_path[path] != normalized:
                raise HTTPException(status_code=409, detail="Bu dosya farklı medya bilgileriyle zaten eklenmiş.")
            continue
        by_path[path] = normalized
        additions.append(normalized)
    return additions
