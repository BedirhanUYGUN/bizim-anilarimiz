"""Dosya yükleme ve indirme uçları.

İstemci dosyaya yalnızca backend'in ürettiği **imzalı bilet** ile erişir
(bkz. `app/services/storage.py`). Bilet tek bir işleme (`get` / `put`), tek bir
nesne yoluna ve bir son kullanma anına bağlıdır; bu yüzden bu uçlar oturum
doğrulaması istemez — yetki biletin kendisindedir.

Yükleme akışı:
  1. İstemci `POST /memories/uploads/presign` ile bilet ister.
  2. Dönen `upload_url` adresine dosyayı `PUT` eder.
  3. Oluşan `storage_path` değerini anı/kapsül kaydında kullanır.
"""

from __future__ import annotations

import logging
import mimetypes
import stat

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from fastapi.responses import FileResponse

from app.api.rate_limit import limiter
from app.services.storage import BUCKET_RULES, ObjectStorage, StorageError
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


def _check(operation: str, storage_path: str, token: str | None) -> ObjectStorage:
    storage = _storage()
    try:
        storage.verify_token(operation, storage_path, token)
    except StorageError as exc:
        logger.info("storage_token_rejected op=%s path=%s reason=%s", operation, storage_path, exc)
        raise _DENIED from exc
    return storage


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
        storage = _check("get", storage_path, token)

    try:
        path = storage.resolve(bucket, object_path)
        metadata = path.stat()
        if not stat.S_ISREG(metadata.st_mode):
            raise OSError("Not a regular file")
    except (StorageError, OSError):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dosya bulunamadı.") from None

    content_type = mimetypes.guess_type(object_path)[0] or "application/octet-stream"
    # FileResponse streams bounded chunks and implements HTTP byte ranges for
    # video seeking. Ticket/path checks happen before any file response is built.
    return FileResponse(
        path=path,
        stat_result=metadata,
        media_type=content_type,
        headers={
            # Bilet kısa ömürlü; aracı önbellekler kopya tutmasın. Herkese
            # açık bucket'larda (avatar) uzun önbellek verilir.
            "Cache-Control": "public, max-age=86400" if rule.public else "private, max-age=60",
            "X-Content-Type-Options": "nosniff",
            # Tarayıcıda gömülü çalıştırma riskini kapat.
            "Content-Disposition": "inline",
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
    storage = _check("put", storage_path, token)

    rule = BUCKET_RULES.get(bucket)
    if rule is None:
        raise _DENIED

    # Gövdeyi okumadan önce bildirilen uzunluğu kontrol et: sınırı aşan istek
    # diske hiç dokunmadan reddedilir.
    declared_length = request.headers.get("content-length")
    if declared_length and declared_length.isdigit() and int(declared_length) > rule.max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Dosya çok büyük.",
        )

    body = await request.body()
    if not body:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Boş dosya.")

    content_type = request.headers.get("content-type") or mimetypes.guess_type(object_path)[0]
    try:
        storage.write(storage_path, body, content_type=content_type)
    except StorageError as exc:
        message = str(exc)
        if "çok büyük" in message:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail=message
            ) from exc
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message) from exc

    return {"storage_path": storage_path, "size": len(body)}
