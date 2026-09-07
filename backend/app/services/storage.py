"""Disk tabanlı nesne deposu.

Supabase Storage'ın yerini alır. Dosyalar sunucudaki bir dizinde
`{STORAGE_ROOT}/{bucket}/{object_path}` düzeninde tutulur; `object_path`
uygulamanın ürettiği `{couple_id}/{uuid}-dosya.ext` biçimidir.

İstemci dosyaya doğrudan erişmez. Backend, kısa ömürlü **imzalı bilet**
üretir; istemci bu biletle `/storage/...` uçlarına yükleme (PUT) veya indirme
(GET) yapar. Bilet HMAC-SHA256 ile imzalanır ve tek bir işleme, tek bir yola
ve tek bir son kullanma anına bağlıdır — başka bir yola taşınamaz.

Depolama arayüzü bilinçli olarak dar tutuldu (oku / yaz / taşı / sil / listele
+ bilet üret). İleride S3 uyumlu bir arka uca geçilirse değişecek tek yer bu
sınıftır.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import os
import shutil
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable
from urllib.parse import quote

logger = logging.getLogger(__name__)

#: Bucket başına boyut ve MIME kısıtları. Değerler Supabase'deki bucket
#: tanımlarıyla (migration 03) birebir aynıdır; istemci davranışı değişmesin.
BUCKET_RULES: dict[str, "BucketRule"] = {}


@dataclass(frozen=True)
class BucketRule:
    name: str
    max_bytes: int
    allowed_mime_types: frozenset[str]
    public: bool = False


def _rule(name: str, max_bytes: int, mimes: Iterable[str], *, public: bool = False) -> None:
    BUCKET_RULES[name] = BucketRule(name, max_bytes, frozenset(mimes), public)


_IMAGE = ["image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif"]
_VIDEO = ["video/mp4", "video/quicktime"]

_rule("memories", 100 * 1024 * 1024, _IMAGE + _VIDEO)
_rule("avatars", 5 * 1024 * 1024, ["image/jpeg", "image/png", "image/webp"], public=True)
_rule("capsules", 100 * 1024 * 1024, ["image/jpeg", "image/png", "image/gif", "image/webp"] + _VIDEO)
_rule("bucket-proofs", 20 * 1024 * 1024, _IMAGE)


class StorageError(RuntimeError):
    """Depolama katmanı hatası (yol geçersiz, bilet süresi dolmuş, vb.)."""


class ObjectStorage:
    """Yerel diskte yaşayan nesne deposu."""

    #: İmzalı indirme biletinin varsayılan ömrü. Supabase döneminden devralındı:
    #: couple arşivlendiğinde eski partnerin elindeki bağlantılar en geç bu süre
    #: içinde ölür (S-009).
    DEFAULT_DOWNLOAD_TTL = 300
    #: Yükleme bileti ömrü; büyük video yüklemeleri için geniş tutulur.
    DEFAULT_UPLOAD_TTL = 900

    def __init__(self, settings) -> None:
        self.root = Path(settings.storage_root).resolve()
        self.signing_secret = settings.storage_signing_secret
        self.public_base_url = settings.public_api_base_url.rstrip("/")
        self.root.mkdir(parents=True, exist_ok=True)

    # -- yol güvenliği --------------------------------------------------------

    def resolve(self, bucket: str, object_path: str) -> Path:
        """`{root}/{bucket}/{object_path}` yolunu güvenle çöz.

        Kök dizinin dışına çıkan her yol reddedilir — `..`, mutlak yol ve
        sembolik bağ üzerinden kaçış dahil.
        """
        if not bucket or bucket not in BUCKET_RULES:
            raise StorageError(f"Bilinmeyen bucket: {bucket!r}")
        if not object_path or object_path.startswith("/") or "\\" in object_path:
            raise StorageError("Geçersiz nesne yolu.")

        candidate = (self.root / bucket / object_path).resolve()
        bucket_root = (self.root / bucket).resolve()
        if candidate != bucket_root and bucket_root not in candidate.parents:
            raise StorageError("Nesne yolu bucket dizininin dışına çıkıyor.")
        return candidate

    @staticmethod
    def split(storage_path: str) -> tuple[str, str] | None:
        """`"memories/abc/def.jpg"` → `("memories", "abc/def.jpg")`."""
        if not storage_path:
            return None
        bucket, _, object_path = storage_path.partition("/")
        if not bucket or not object_path:
            return None
        return bucket, object_path

    # -- imzalı biletler ------------------------------------------------------

    def _sign(self, operation: str, storage_path: str, expires_at: int) -> str:
        message = f"{operation}:{storage_path}:{expires_at}".encode("utf-8")
        digest = hmac.new(self.signing_secret.encode("utf-8"), message, hashlib.sha256).digest()
        signature = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
        return f"{expires_at}.{signature}"

    def verify_token(self, operation: str, storage_path: str, token: str | None) -> None:
        """Bileti doğrula; geçersizse `StorageError` fırlat."""
        if not token or "." not in token:
            raise StorageError("Bilet eksik veya bozuk.")
        raw_expiry, _, _ = token.partition(".")
        try:
            expires_at = int(raw_expiry)
        except ValueError as exc:
            raise StorageError("Bilet bozuk.") from exc
        expected = self._sign(operation, storage_path, expires_at)
        if not hmac.compare_digest(expected, token):
            raise StorageError("Bilet imzası geçersiz.")
        if expires_at < int(time.time()):
            raise StorageError("Bilet süresi dolmuş.")

    def _ticket_url(self, operation: str, storage_path: str, ttl: int) -> tuple[str, str, int]:
        expires_at = int(time.time()) + ttl
        token = self._sign(operation, storage_path, expires_at)
        url = f"{self.public_base_url}/storage/{quote(storage_path)}?token={token}"
        return url, token, expires_at

    def download_url(self, storage_path: str | None, expires_in: int | None = None) -> str | None:
        if not storage_path or self.split(storage_path) is None:
            return None
        url, _, _ = self._ticket_url("get", storage_path, expires_in or self.DEFAULT_DOWNLOAD_TTL)
        return url

    def download_urls(self, storage_paths: Iterable[str], expires_in: int | None = None) -> dict[str, str | None]:
        return {path: self.download_url(path, expires_in) for path in storage_paths if path}

    def upload_ticket(self, storage_path: str, expires_in: int | None = None) -> dict[str, object]:
        ttl = expires_in or self.DEFAULT_UPLOAD_TTL
        url, token, _ = self._ticket_url("put", storage_path, ttl)
        return {"upload_url": url, "token": token, "expires_in_seconds": ttl}

    # -- nesne işlemleri ------------------------------------------------------

    def read(self, storage_path: str) -> bytes | None:
        parts = self.split(storage_path)
        if parts is None:
            return None
        try:
            path = self.resolve(*parts)
            return path.read_bytes()
        except (StorageError, OSError):
            return None

    def write(self, storage_path: str, data: bytes, *, content_type: str | None = None) -> None:
        """Nesneyi diske yaz. Bucket kuralları burada uygulanır."""
        parts = self.split(storage_path)
        if parts is None:
            raise StorageError("Geçersiz nesne yolu.")
        bucket, _ = parts
        rule = BUCKET_RULES[bucket] if bucket in BUCKET_RULES else None
        if rule is None:
            raise StorageError(f"Bilinmeyen bucket: {bucket!r}")
        if len(data) > rule.max_bytes:
            raise StorageError(f"Dosya çok büyük: {len(data)} bayt, üst sınır {rule.max_bytes} bayt.")
        normalized_type = (content_type or "").split(";", 1)[0].strip().lower()
        if normalized_type and normalized_type not in rule.allowed_mime_types:
            raise StorageError(f"Desteklenmeyen dosya türü: {normalized_type}")

        path = self.resolve(*parts)
        path.parent.mkdir(parents=True, exist_ok=True)
        # Yarım yazılmış dosya görünmesin: önce geçici ada yaz, sonra yerine koy.
        tmp = path.with_name(path.name + ".part")
        tmp.write_bytes(data)
        os.replace(tmp, path)

    def exists(self, storage_path: str) -> bool:
        parts = self.split(storage_path)
        if parts is None:
            return False
        try:
            return self.resolve(*parts).is_file()
        except StorageError:
            return False

    def size(self, storage_path: str) -> int | None:
        parts = self.split(storage_path)
        if parts is None:
            return None
        try:
            return self.resolve(*parts).stat().st_size
        except (StorageError, OSError):
            return None

    def move(self, bucket: str, from_path: str, to_path: str) -> bool:
        """Nesneyi bucket içinde taşı. Best-effort: hata durumunda False."""
        try:
            source = self.resolve(bucket, from_path)
            target = self.resolve(bucket, to_path)
        except StorageError as exc:
            logger.warning("storage_move_failed bucket=%s from=%s to=%s error=%s", bucket, from_path, to_path, exc)
            return False
        if not source.is_file():
            logger.warning("storage_move_failed bucket=%s from=%s neden=kaynak yok", bucket, from_path)
            return False
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(source), str(target))
        except OSError as exc:
            logger.warning("storage_move_failed bucket=%s from=%s to=%s error=%s", bucket, from_path, to_path, exc)
            return False
        return True

    def delete(self, storage_path: str) -> bool:
        """Nesneyi sil. Zaten yoksa da True döner (silme amacı gerçekleşmiştir)."""
        parts = self.split(storage_path)
        if parts is None:
            return False
        try:
            path = self.resolve(*parts)
        except StorageError as exc:
            logger.warning("storage_delete_failed path=%s error=%s", storage_path, exc)
            return False
        try:
            path.unlink(missing_ok=True)
        except OSError as exc:
            logger.warning("storage_delete_failed path=%s error=%s", storage_path, exc)
            return False
        self._prune_empty_dirs(path.parent)
        return True

    def _prune_empty_dirs(self, directory: Path) -> None:
        """Silme sonrası boş kalan couple/bucket klasörlerini topla."""
        try:
            current = directory.resolve()
        except OSError:
            return
        while current != self.root and self.root in current.parents:
            try:
                next(current.iterdir())
                return
            except StopIteration:
                pass
            except OSError:
                return
            try:
                current.rmdir()
            except OSError:
                return
            current = current.parent

    def iter_objects(self, bucket: str) -> Iterable[tuple[str, float]]:
        """Bucket içindeki `(storage_path, mtime)` çiftlerini üret.

        Sahipsiz dosya temizliği (eski `cleanup_orphan_storage`) bunu kullanır.
        """
        try:
            bucket_root = (self.root / bucket).resolve()
        except OSError:
            return
        if not bucket_root.is_dir():
            return
        for path in bucket_root.rglob("*"):
            if not path.is_file() or path.name.endswith(".part"):
                continue
            try:
                relative = path.relative_to(bucket_root).as_posix()
                yield f"{bucket}/{relative}", path.stat().st_mtime
            except (OSError, ValueError):
                continue
