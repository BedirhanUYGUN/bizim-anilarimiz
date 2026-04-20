from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from app.api.deps import get_current_user_id, get_data_store
from app.schemas.common import MessageResponse
from app.schemas.memory import (
    MemoryCommentCreateRequest,
    MemoryCommentResponse,
    MemoryCreateRequest,
    MemoryMapPoint,
    MemoryMediaAppendRequest,
    MemoryResponse,
    UploadPresignRequest,
    UploadPresignResponse,
)
from app.services.store import StoreProtocol

router = APIRouter(tags=["memories"])

# F2.4 — Media validation constants
ALLOWED_CONTENT_TYPES = {
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
    "image/heic",
    "image/heif",
    "video/mp4",
    "video/quicktime",
}

MAX_FILE_SIZE_BYTES = {
    "image": 20 * 1024 * 1024,  # 20 MB
    "video": 100 * 1024 * 1024,  # 100 MB
}


@router.post("/memories", response_model=MemoryResponse)
async def create_memory(
    payload: MemoryCreateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MemoryResponse:
    return MemoryResponse.model_validate(store.create_memory(user_id, payload.model_dump()))


@router.get("/memories", response_model=list[MemoryResponse])
async def list_memories(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> list[MemoryResponse]:
    memories = store.list_memories(user_id, limit, offset)
    return [MemoryResponse.model_validate(memory) for memory in memories]


@router.get("/memories/map", response_model=list[MemoryMapPoint])
async def get_memory_map(
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> list[MemoryMapPoint]:
    return [MemoryMapPoint.model_validate(point) for point in store.memories_map(user_id)]


@router.post("/uploads/presign", response_model=UploadPresignResponse)
async def create_upload_presign(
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

    # F2.4 — Validate file size if provided
    if payload.content_length is not None:
        category = "video" if payload.content_type.startswith("video/") else "image"
        max_size = MAX_FILE_SIZE_BYTES[category]
        if payload.content_length > max_size:
            raise HTTPException(
                status_code=400,
                detail=f"File too large ({payload.content_length} bytes). "
                f"Max for {category}: {max_size // (1024 * 1024)} MB",
            )

    return UploadPresignResponse.model_validate(
        store.create_upload_presign(user_id, payload.file_name, payload.folder)
    )


@router.get("/memories/{memory_id}", response_model=MemoryResponse)
async def get_memory(
    memory_id: str,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MemoryResponse:
    return MemoryResponse.model_validate(store.get_memory(user_id, memory_id))


@router.delete("/memories/{memory_id}", status_code=204)
async def delete_memory(
    memory_id: str,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> Response:
    couple_id = store.get_active_couple_id(user_id)
    if not couple_id:
        raise HTTPException(status_code=404, detail="Memory not found.")
    if not store.delete_memory(memory_id, couple_id):
        raise HTTPException(status_code=404, detail="Memory not found.")
    return Response(status_code=204)


@router.post("/memories/{memory_id}/comments", response_model=MemoryCommentResponse)
async def add_memory_comment(
    memory_id: str,
    payload: MemoryCommentCreateRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MemoryCommentResponse:
    return MemoryCommentResponse.model_validate(store.add_comment(user_id, memory_id, payload.body))


@router.post("/memories/{memory_id}/media", response_model=MemoryResponse)
async def add_memory_media(
    memory_id: str,
    payload: MemoryMediaAppendRequest,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MemoryResponse:
    media_payload = [item.model_dump() for item in payload.media]
    return MemoryResponse.model_validate(
        store.add_memory_media(user_id, memory_id, media_payload)
    )


@router.delete("/memories/{memory_id}/media/{media_id}", response_model=MessageResponse)
async def delete_memory_media(
    memory_id: str,
    media_id: str,
    user_id: str = Depends(get_current_user_id),
    store: StoreProtocol = Depends(get_data_store),
) -> MessageResponse:
    return MessageResponse.model_validate(store.delete_memory_media(user_id, memory_id, media_id))
