"""Dosya yükleme ve indirme uçları.

İstemci dosyaya yalnızca backend'in ürettiği **imzalı bilet** ile erişir
(bkz. `app/services/storage.py`). Bilet tek bir işleme (`get` / `put`), tek bir
nesne yoluna ve bir son kullanma anına bağlıdır; bu yüzden bu uçlar oturum
doğrulaması istemez — yetki biletin kendisindedir. Yükleme bileti izinli bayt
sayısını ve içerik türünü de taşır.

Yükleme akışı:
  1. İstemci `POST /memories/uploads/presign` ile bilet ister.
  2. Dönen `upload_url` adresine dosyayı `PUT` eder.
  3. Oluşan `storage_path` değerini anı/kapsül kaydında kullanır.
"""

from __future__ import annotations

import logging
import stat
from functools import partial

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from starlette.requests import ClientDisconnect

from app.api.rate_limit import limiter
from app.services.storage import (
    BUCKET_RULES,
    ObjectStorage,
    StorageError,
    StorageFullError,
    StorageTooLargeError,
    TooManyUploadsError,
    UploadGrant,
    UploadSupersededError,
    content_type_for_path,
)
from app.services.store import get_store

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/storage", tags=["storage"])

#: Bilet doğrulaması başarısız olduğunda dışarıya tek tip mesaj verilir: hangi
#: nesnenin var olduğu bilgisini sızdırmamak için "yok" ile "yetkisiz" ayrılmaz.
_DENIED = HTTPException(
    status_code=status.HTTP_403_FORBIDDEN,
    detail="Bağlantı geçersiz ya da süresi dolmuş.",
)


def _storage() -> ObjectStorage:
    store = get_store()
    storage = getattr(store, "storage", None)
    if storage is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Dosya deposu yapılandırılmamış.",
        )
    return storage


def _check(operation: str, storage_path: str, token: str | None) -> tuple[ObjectStorage, UploadGrant | None]:
    storage = _storage()
    try:
        grant = storage.verify_token(operation, storage_path, token)
    except StorageError as exc:
        logger.info("storage_token_rejected op=%s path=%s reason=%s", operation, storage_path, exc)
        raise _DENIED from exc
    return storage, grant


@router.get("/{bucket}/{object_path:path}")
@limiter.limit("300/minute")
async def download_object(
    request: Request,
    bucket: str,
    object_path: str,
    token: str | None = Query(default=None),
) -> Response:
    storage_path = f"{bucket}/{object_path}"
    rule = BUCKET_RULES.get(bucket)
    if rule is None:
        raise _DENIED
    if rule.public:
        # Avatarlar herkese açıktır (Supabase döneminde de `public` bucket'tı).
        # Yol içindeki UUID tahmin edilemez; profil fotoğrafının bilete
        # bağlanması, kısa ömürlü bağlantılar yüzünden her açılışta yeniden
        # indirilmesine yol açardı.
        storage = _storage()
    else:
        storage, _ = _check("get", storage_path, token)

    try:
        path = storage.resolve(bucket, object_path)
        metadata = path.stat()
        if not stat.S_ISREG(metadata.st_mode):
            raise OSError("Not a regular file")
    except (StorageError, OSError):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dosya bulunamadı.") from None

    # Tür yalnızca izin listesinden gelir: listede olmayan uzantı (ör. eski bir
    # .html) tarayıcıda çalışmaz, dosya olarak iner.
    content_type = content_type_for_path(object_path)
    # FileResponse streams bounded chunks and implements HTTP byte ranges for
    # video seeking. Ticket/path checks happen before any file response is built.
    return FileResponse(
        path=path,
        stat_result=metadata,
        media_type=content_type or "application/octet-stream",
        headers={
            # Bilet kısa ömürlü; aracı önbellekler kopya tutmasın. Herkese
            # açık bucket'larda (avatar) uzun önbellek verilir.
            "Cache-Control": "public, max-age=86400" if rule.public else "private, max-age=60",
            "X-Content-Type-Options": "nosniff",
            # Tarayıcıda gömülü çalıştırma riskini kapat.
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "Content-Disposition": "inline" if content_type else "attachment",
        },
    )


@router.put("/{bucket}/{object_path:path}")
@limiter.limit("120/minute")
async def upload_object(
    request: Request,
    bucket: str,
    object_path: str,
    token: str | None = Query(default=None),
) -> dict[str, object]:
    storage_path = f"{bucket}/{object_path}"
    storage, grant = _check("put", storage_path, token)

    rule = BUCKET_RULES.get(bucket)
    if rule is None or grant is None:
        raise _DENIED

    sent_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if grant.content_type not in rule.allowed_mime_types or sent_type not in ("", grant.content_type):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Desteklenmeyen dosya türü.")

    store = get_store()
    # Ayırması silinmiş (ör. anısı silinmiş) bilet gövde okunmadan reddedilir.
    owner_id = await run_in_threadpool(store.get_upload_owner, storage_path)

    max_bytes = min(grant.max_bytes, rule.max_bytes)
    # Gövdeyi okumadan önce bildirilen uzunluğu kontrol et: sınırı aşan istek
    # diske hiç dokunmadan reddedilir. Uzunluk bildirilmese de yazma aynı sınırda kesilir.
    declared_length = request.headers.get("content-length", "")
    try:
        if declared_length.isdigit() and int(declared_length) > max_bytes:
            raise StorageTooLargeError("Dosya çok büyük.")
        storage.ensure_free_space(max_bytes)
        size = await storage.write_stream(
            storage_path,
            request.stream(),
            owner_id=owner_id,
            max_bytes=max_bytes,
            content_type=grant.content_type,
            complete=partial(store.complete_upload, storage_path),
        )
    except UploadSupersededError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except TooManyUploadsError as exc:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(exc)) from exc
    except StorageTooLargeError as exc:
        raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail=str(exc)) from exc
    except StorageFullError as exc:
        raise HTTPException(status_code=status.HTTP_507_INSUFFICIENT_STORAGE, detail=str(exc)) from exc
    except StorageError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except ClientDisconnect as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Yükleme yarıda kesildi.") from exc

    return {"storage_path": storage_path, "size": size}
