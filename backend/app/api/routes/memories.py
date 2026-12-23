from __future__ import annotations

import json
import re
import tempfile
import zipfile
from contextlib import suppress
from datetime import date, datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import UUID4
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_current_user_id, get_data_store
from app.api.rate_limit import limiter
from app.schemas.common import MemoryMediaFilter, MessageResponse
from app.schemas.memory import (
    MemoryCommentCreateRequest,
    MemoryCommentResponse,
    MemoryCreateRequest,
    MemoryMapPoint,
    MemoryMediaAppendRequest,
    MemoryResponse,
    MemoryUpdateRequest,
    UploadPresignRequest,
    UploadPresignResponse,
)
from app.services.notifications import dispatch_push_notification
from app.services.storage import CONTENT_TYPE_EXTENSIONS, upload_file_name
from app.services.store import StoreProtocol

_SAFE_FILENAME = re.compile(r"[^A-Za-z0-9._-]+")


def _json_default(value: Any) -> Any:
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    raise TypeError(f"Object of type {type(value).__name__} is not JSON serializable")


def _safe_filename(name: str) -> str:
    cleaned = _SAFE_FILENAME.sub("_", name).strip("._")
    return cleaned or "media"

router = APIRouter(tags=["memories"])

# F2.4 — Media validation constants
# A5 — export ZIP toplam uncompressed boyutu için soft cap. Bu sınırın üzerine
# çıkan exportlar 413 ile reddedilir; kullanıcı parça parça (filtreli) ihraç
# istemeli. SpooledTemporaryFile (50MB RAM → disk) zaten RAM patlamasını
# engelliyor; soft cap disk dolması ve kötüye kullanım riskine karşı.
EXPORT_TOTAL_BYTES_LIMIT = 500 * 1024 * 1024


ALLOWED_CONTENT_TYPES = set(CONTENT_TYPE_EXTENSIONS)

MAX_FILE_SIZE_BYTES = {
    "image": 20 * 1024 * 1024,  # 20 MB
    "video": 100 * 1024 * 1024,  # 100 MB
}


@router.post("/memories", response_model=MemoryResponse)
async def create_memory(
    background_tasks: BackgroundTasks,
    payload: MemoryCreateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MemoryResponse:
    memory = store.create_memory(user_id, payload.model_dump())
    if memory.get("_notification"):
        background_tasks.add_task(dispatch_push_notification, store, memory["_notification"])
    return MemoryResponse.model_validate(memory)


@router.get("/memories", response_model=list[MemoryResponse])
async def list_memories(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    q: str | None = Query(default=None, max_length=200),
    media_type: MemoryMediaFilter | None = Query(default=None),
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> list[MemoryResponse]:
    memories = await run_in_threadpool(store.list_memories, user_id, limit, offset, q=q, media_type=media_type)
    return [MemoryResponse.model_validate(memory) for memory in memories]


@router.get("/memories/map", response_model=list[MemoryMapPoint])
async def get_memory_map(
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> list[MemoryMapPoint]:
    return [MemoryMapPoint.model_validate(point) for point in store.memories_map(user_id)]


def _build_export_zip(memories: list[dict[str, Any]], files: dict[str, Path]) -> tempfile.SpooledTemporaryFile:
    """ZIP'i diskteki dosyalardan kur. Olay döngüsü dışında çalışır."""
    entries: list[tuple[Path, str]] = []
    total_bytes = 0
    for memory in memories:
        for media in memory.get("media", []):
            path = files.get(media.get("storage_path"))
            if path is None:
                continue
            with suppress(FileNotFoundError):
                total_bytes += path.stat().st_size
                entries.append((path, f"media/{memory['id']}/{_safe_filename(path.name)}"))

    # A5 — Soft cap: hiçbir dosya okunmadan, toplam boyut üzerinden karar verilir.
    if total_bytes > EXPORT_TOTAL_BYTES_LIMIT:
        raise HTTPException(status_code=413, detail="Anılar çok büyük, parça parça ihraç gerekli.")

    # B-034 / S-021: 50MB'a kadar RAM, üstünde disk. `ZipFile.write` kaynağı
    # parça parça kopyalar; hiçbir medya bütünüyle belleğe alınmaz.
    buf = tempfile.SpooledTemporaryFile(max_size=50 * 1024 * 1024)
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "memories.json",
            json.dumps(memories, default=_json_default, ensure_ascii=False, indent=2),
        )
        for path, arcname in entries:
            # Dışa aktarma sürerken silinen dosya atlanır.
            with suppress(FileNotFoundError):
                zf.write(path, arcname)
    buf.seek(0)
    return buf


@router.get("/memories/export")
@limiter.limit("5/hour")
async def export_memories_zip(
    request: Request,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> StreamingResponse:
    """
    Tüm anıları + medya binary'lerini ZIP olarak indirir.
    İçerik:
      - memories.json — anı metadata listesi (Pydantic serialization)
      - media/{memory_id}/{filename} — her medya dosyasının binary'si (varsa)
    """
    memories, files = await run_in_threadpool(store.export_memories, user_id)
    buf = await run_in_threadpool(_build_export_zip, memories, files)
    today = date.today().isoformat()
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="anilarimiz-{today}.zip"'},
    )


@router.post("/uploads/presign", response_model=UploadPresignResponse)
@limiter.limit("300/hour")
async def create_upload_presign(
    request: Request,
    payload: UploadPresignRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> UploadPresignResponse:
    # F2.4 — Validate content type
    if payload.content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported content type: {payload.content_type}. "
            f"Allowed: {', '.join(sorted(ALLOWED_CONTENT_TYPES))}",
        )

    # F2.4 + B-036 — content_length artık şemada zorunlu (None değil).
    # Boyut kontrolü her presign isteğinde uygulanır; bypass akışı yok.
    category = "video" if payload.content_type.startswith("video/") else "image"
    max_size = MAX_FILE_SIZE_BYTES[category]
    if payload.content_length > max_size:
        raise HTTPException(
            status_code=400,
            detail=f"File too large ({payload.content_length} bytes). "
            f"Max for {category}: {max_size // (1024 * 1024)} MB",
        )

    return UploadPresignResponse.model_validate(
        await run_in_threadpool(
            store.create_upload_presign,
            user_id,
            upload_file_name(payload.file_name, payload.content_type),
            payload.folder,
            content_type=payload.content_type,
            content_length=payload.content_length,
        )
    )


@router.get("/memories/{memory_id}", response_model=MemoryResponse)
async def get_memory(
    memory_id: UUID4,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MemoryResponse:
    return MemoryResponse.model_validate(store.get_memory(user_id, str(memory_id)))


@router.patch("/memories/{memory_id}", response_model=MemoryResponse)
async def update_memory(
    memory_id: UUID4,
    payload: MemoryUpdateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MemoryResponse:
    update_payload = payload.model_dump(exclude_unset=True)
    return MemoryResponse.model_validate(
        store.update_memory(user_id, str(memory_id), update_payload)
    )


@router.delete("/memories/{memory_id}", status_code=204)
async def delete_memory(
    memory_id: UUID4,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> Response:
    if not store.delete_memory(user_id, str(memory_id)):
        raise HTTPException(status_code=404, detail="Memory not found.")
    return Response(status_code=204)


@router.post("/memories/{memory_id}/comments", response_model=MemoryCommentResponse)
async def add_memory_comment(
    memory_id: UUID4,
    payload: MemoryCommentCreateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MemoryCommentResponse:
    return MemoryCommentResponse.model_validate(store.add_comment(user_id, str(memory_id), payload.body))


@router.delete(
    "/memories/{memory_id}/comments/{comment_id}",
    response_model=MessageResponse,
)
async def delete_memory_comment(
    memory_id: UUID4,
    comment_id: UUID4,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MessageResponse:
    """A9 — Yorum sahibinin kendi yorumunu silmesi. Couple üyeliği zorunlu;
    yorumun yazarı dışında kimse silemez (403)."""
    store.delete_memory_comment(user_id, str(memory_id), str(comment_id))
    return MessageResponse(message="Yorum silindi.")


@router.post("/memories/{memory_id}/media", response_model=MemoryResponse)
async def add_memory_media(
    memory_id: UUID4,
    payload: MemoryMediaAppendRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MemoryResponse:
    media_payload = [item.model_dump() for item in payload.media]
    return MemoryResponse.model_validate(
        store.add_memory_media(
            user_id, str(memory_id), media_payload,
            client_operation_id=str(payload.client_operation_id) if payload.client_operation_id else None,
        )
    )


@router.delete("/memories/{memory_id}/media/{media_id}", response_model=MessageResponse)
async def delete_memory_media(
    memory_id: UUID4,
    media_id: UUID4,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MessageResponse:
    return MessageResponse.model_validate(
        store.delete_memory_media(user_id, str(memory_id), str(media_id))
    )
