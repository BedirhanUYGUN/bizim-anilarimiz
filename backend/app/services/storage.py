"""Disk tabanlı nesne deposu.

Supabase Storage'ın yerini alır. Dosyalar sunucudaki bir dizinde
`{STORAGE_ROOT}/{bucket}/{object_path}` düzeninde tutulur; `object_path`
uygulamanın ürettiği `{couple_id}/{uuid}-dosya.ext` biçimidir.

İstemci dosyaya doğrudan erişmez. Backend, kısa ömürlü **imzalı bilet**
üretir; istemci bu biletle `/storage/...` uçlarına yükleme (PUT) veya indirme
(GET) yapar. Bilet HMAC-SHA256 ile imzalanır ve tek bir işleme, tek bir yola
ve tek bir son kullanma anına bağlıdır — başka bir yola taşınamaz. Yükleme
bileti ayrıca izinli bayt sayısını ve içerik türünü taşır.

Depolama arayüzü bilinçli olarak dar tutuldu (oku / yaz / taşı / sil / listele
+ bilet üret). İleride S3 uyumlu bir arka uca geçilirse değişecek tek yer bu
sınıftır.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import logging
import os
import secrets
import shutil
import time
from collections.abc import AsyncIterable, Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Iterable
from urllib.parse import quote, unquote, urlsplit
from uuid import UUID

from starlette.concurrency import run_in_threadpool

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


#: İçerik türü → dosya uzantıları; ilki, uzantısız gelen ada eklenen uzantıdır.
CONTENT_TYPE_EXTENSIONS: dict[str, tuple[str, ...]] = {
    "image/jpeg": (".jpg", ".jpeg"),
    "image/png": (".png",),
    "image/gif": (".gif",),
    "image/webp": (".webp",),
    "image/heic": (".heic", ".heif"),
    "image/heif": (".heif", ".heic"),
    "video/mp4": (".mp4",),
    "video/quicktime": (".mov",),
}
#: İndirmede kullanılan ters eşleme. Listede olmayan uzantı tarayıcıda açılmaz.
_EXTENSION_CONTENT_TYPES = {
    extensions[0]: content_type for content_type, extensions in CONTENT_TYPE_EXTENSIONS.items()
} | {".jpeg": "image/jpeg"}

#: HEIF ailesi ile mp4/mov aynı kapsayıcıyı (ISO BMFF) kullanır; `ftyp` kutusundaki
#: marka ikisini ayırır.
_HEIF_BRANDS = {b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx", b"hevm", b"hevs", b"mif1", b"msf1"}
#: Aynı kapsayıcıdaki AVIF desteklenmez; video sanılmamalı.
_AVIF_BRANDS = {b"avif", b"avis"}
#: Eski QuickTime dosyaları `ftyp` olmadan doğrudan bu kutulardan biriyle başlar.
_QUICKTIME_LEADING_ATOMS = {b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot"}

#: Yüklemede bellekte tutulan en büyük parça.
_WRITE_BUFFER_BYTES = 1024 * 1024
#: Bu sürede hiç veri gelmezse yükleme düşürülür: sessizce kopan bir bağlantı
#: yükleme kilidini tutmaya devam edemez.
_READ_TIMEOUT_SECONDS = 60
#: Kullanıcı başına aynı anda sürebilecek yükleme.
_MAX_CONCURRENT_UPLOADS = 4


class StorageError(RuntimeError):
    """Depolama katmanı hatası (yol geçersiz, bilet süresi dolmuş, vb.)."""


class StorageTooLargeError(StorageError):
    """Gövde izin verilen boyutu aştı."""


class StorageFullError(StorageError):
    """Disk, ayrılmış boş alanın altına düşecek."""


class UploadSupersededError(StorageError):
    """Aynı nesneye gelen yeni istek bu yüklemeyi devraldı."""


class TooManyUploadsError(StorageError):
    """Kullanıcının eşzamanlı yükleme sınırı doldu."""


@dataclass(frozen=True)
class UploadGrant:
    """İmzalı yükleme biletinin verdiği izin."""

    max_bytes: int
    content_type: str


@dataclass
class _ObjectUploads:
    """Bir nesneye süren istekler; geçerli olan en son gelendir."""

    owner_id: str
    current: _UploadSlot | None = None
    requests: int = 0
    # Dosyayı yerine koyma ile kota kaydı birlikte yapılır; iki istek araya giremez.
    commit: asyncio.Lock = field(default_factory=asyncio.Lock)


@dataclass(frozen=True, eq=False)
class _UploadSlot:
    uploads: _ObjectUploads

    def ensure_current(self) -> None:
        if self.uploads.current is not self:
            raise UploadSupersededError("Bu yüklemenin yerini aynı dosyanın yeni denemesi aldı.")


def upload_file_name(file_name: str, content_type: str) -> str:
    """Adın uzantısını içerik türüne uydur; uyuşmayan uzantı türünkiyle değişir.

    Yayındaki mobil sürüm uzantısız ad ya da türle uyuşmayan uzantı (`image/webp`
    türünde `.jpg`) gönderebilir. İçeriğin kendisi yükleme sırasında denetlenir.
    """
    extensions = CONTENT_TYPE_EXTENSIONS[content_type]
    name = PurePosixPath(file_name)
    if name.suffix.lower() in extensions:
        return file_name
    # Uzayan uzantı 200 karakterlik ad sınırını aşmasın.
    return name.stem[:195].rstrip(".") + extensions[0]


def content_type_for_path(storage_path: str) -> str | None:
    """Dosyanın sunulacağı içerik türü; izin listesinde değilse None."""
    return _EXTENSION_CONTENT_TYPES.get(PurePosixPath(storage_path).suffix.lower())


def avatar_storage_path(avatar_url: str | None) -> str | None:
    """Profil fotoğrafı bağlantısından depo yolu; bizim avatarımız değilse None."""
    _, _, storage_path = unquote(urlsplit(avatar_url or "").path).partition("/storage/")
    return storage_path if storage_path.startswith("avatars/") else None


def storage_object_id(storage_path: str) -> str | None:
    """Dosya adının başındaki UUID; eski/tanınmayan adlarda ve `.part` artıklarında None."""
    if storage_path.endswith(".part"):
        return None
    try:
        return str(UUID(storage_path.rsplit("/", 1)[-1][:36]))
    except ValueError:
        return None


def sniff_content_type(head: bytes) -> str | None:
    """Dosyanın ilk baytlarından gerçek türü; tanınmıyorsa None."""
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    box, brand = head[4:8], head[8:12]
    if head.startswith(b"RIFF"):
        return "image/webp" if brand == b"WEBP" else None
    if box == b"ftyp" and len(brand) == 4:
        if brand in _HEIF_BRANDS:
            return "image/heic"
        if brand in _AVIF_BRANDS:
            return None
        return "video/quicktime" if brand == b"qt  " else "video/mp4"
    return "video/quicktime" if box in _QUICKTIME_LEADING_ATOMS else None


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
        self.min_free_bytes = settings.storage_min_free_mb * 1024 * 1024
        # Nesne yolu → süren yüklemeler. TEK SÜREÇ varsayımı: API tek uvicorn süreci
        # ve tek olay döngüsüyle çalışır (bkz. Dockerfile). Süreç sayısı artarsa bu
        # kayıt veritabanına taşınmalı. Yalnızca olay döngüsünden değiştirilir.
        self._active_uploads: dict[str, _ObjectUploads] = {}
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

    def _sign(self, operation: str, storage_path: str, expires_at: int, *claims: str) -> str:
        """`son_kullanma[.bayt.tür].imza`; `claims` yalnızca yükleme biletinde vardır."""
        message = ":".join([operation, storage_path, str(expires_at), *claims]).encode("utf-8")
        digest = hmac.new(self.signing_secret.encode("utf-8"), message, hashlib.sha256).digest()
        signature = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
        return ".".join([str(expires_at), *claims, signature])

    def verify_token(self, operation: str, storage_path: str, token: str | None) -> UploadGrant | None:
        """Bileti doğrula; geçersizse `StorageError` fırlat. Yüklemede izni döndürür."""
        parts = (token or "").split(".")
        if len(parts) != (4 if operation == "put" else 2):
            raise StorageError("Bilet eksik veya bozuk.")
        raw_expiry, *claims, _ = parts
        try:
            expires_at = int(raw_expiry)
        except ValueError as exc:
            raise StorageError("Bilet bozuk.") from exc
        expected = self._sign(operation, storage_path, expires_at, *claims)
        if not hmac.compare_digest(expected.encode("utf-8"), str(token).encode("utf-8")):
            raise StorageError("Bilet imzası geçersiz.")
        if expires_at < int(time.time()):
            raise StorageError("Bilet süresi dolmuş.")
        return UploadGrant(max_bytes=int(claims[0]), content_type=claims[1]) if claims else None

    def _ticket_url(self, operation: str, storage_path: str, ttl: int, *claims: str) -> tuple[str, str, int]:
        expires_at = int(time.time()) + ttl
        token = self._sign(operation, storage_path, expires_at, *claims)
        url = f"{self.public_base_url}/storage/{quote(storage_path)}?token={token}"
        return url, token, expires_at

    def download_url(self, storage_path: str | None, expires_in: int | None = None) -> str | None:
        if not storage_path or self.split(storage_path) is None:
            return None
        url, _, _ = self._ticket_url("get", storage_path, expires_in or self.DEFAULT_DOWNLOAD_TTL)
        return url

    def download_urls(self, storage_paths: Iterable[str], expires_in: int | None = None) -> dict[str, str | None]:
        return {path: self.download_url(path, expires_in) for path in storage_paths if path}

    def upload_ticket(
        self, storage_path: str, *, max_bytes: int, content_type: str, expires_in: int | None = None
    ) -> dict[str, object]:
        ttl = expires_in or self.DEFAULT_UPLOAD_TTL
        url, token, _ = self._ticket_url("put", storage_path, ttl, str(max_bytes), content_type)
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

    @contextmanager
    def _upload_slot(self, storage_path: str, owner_id: str) -> Iterator[_UploadSlot]:
        """İsteği nesnenin geçerli yüklemesi yap; her çıkışta bırak.

        Aynı nesneye gelen yeni istek eskisini devralır: bağlantısı kopan istemci
        aynı biletle yeniden dener ve kopan isteğin düşmesini bekleyemez.
        """
        uploads = self._active_uploads.get(storage_path)
        if uploads is None or uploads.current is None:
            active = sum(
                item.owner_id == owner_id and item.current is not None for item in self._active_uploads.values()
            )
            if active >= _MAX_CONCURRENT_UPLOADS:
                raise TooManyUploadsError(
                    f"Aynı anda en fazla {_MAX_CONCURRENT_UPLOADS} dosya yükleyebilirsin. "
                    "Süren yüklemeler bitince tekrar dene."
                )
        if uploads is None:
            uploads = self._active_uploads[storage_path] = _ObjectUploads(owner_id)
        slot = _UploadSlot(uploads)
        uploads.current = slot
        uploads.requests += 1
        try:
            yield slot
        finally:
            uploads.requests -= 1
            if uploads.current is slot:
                uploads.current = None
            # Devralınmış istek hâlâ sürüyorsa kayıt (ve yazma kilidi) onunla kalır.
            if not uploads.requests:
                del self._active_uploads[storage_path]

    async def write_stream(
        self,
        storage_path: str,
        chunks: AsyncIterable[bytes],
        *,
        owner_id: str,
        max_bytes: int,
        content_type: str,
        complete: Callable[[int], None],
    ) -> int:
        """Gövdeyi parça parça diske yaz; diskteki dosyanın boyutunu döndür.

        `complete` boyutu kotaya yazar; hata verirse dosya diskte tutulmaz.

        İmza ilk parça diske inmeden, boş alan her parçadan önce denetlenir. Sınır
        aşımı, imza uyuşmazlığı ya da yarıda kopan istek geride geçici dosya bırakmaz.
        """
        with self._upload_slot(storage_path, owner_id) as slot:
            return await self._write_stream(
                slot, storage_path, chunks, max_bytes=max_bytes, content_type=content_type, complete=complete
            )

    async def _write_stream(
        self,
        slot: _UploadSlot,
        storage_path: str,
        chunks: AsyncIterable[bytes],
        *,
        max_bytes: int,
        content_type: str,
        complete: Callable[[int], None],
    ) -> int:
        parts = self.split(storage_path)
        if parts is None:
            raise StorageError("Geçersiz nesne yolu.")
        path = self.resolve(*parts)
        # Aynı biletle gelen eşzamanlı iki istek birbirinin geçici dosyasına yazmasın.
        tmp = path.with_name(f"{path.name}.{secrets.token_hex(4)}.part")
        received = 0
        flushed = False
        buffer = bytearray()

        def flush() -> None:
            slot.ensure_current()
            if not flushed:
                # Aynı sınıf içindeki fark kabul edilir: yayındaki Android sürümü WebP/GIF
                # fotoğrafı JPEG'e çevirip eski türü bildirebiliyor.
                actual_type = sniff_content_type(bytes(buffer[:16]))
                if (
                    actual_type not in BUCKET_RULES[parts[0]].allowed_mime_types
                    or actual_type.split("/")[0] != content_type.split("/")[0]
                ):
                    raise StorageError("Dosya içeriği bildirilen türle uyuşmuyor.")
                path.parent.mkdir(parents=True, exist_ok=True)
            self.ensure_free_space(len(buffer))
            with tmp.open("ab") as handle:
                handle.write(buffer)

        iterator = aiter(chunks)
        try:
            while True:
                try:
                    async with asyncio.timeout(_READ_TIMEOUT_SECONDS):
                        chunk = await anext(iterator)
                except StopAsyncIteration:
                    break
                except TimeoutError as exc:
                    raise StorageError("Yükleme yarıda kesildi.") from exc
                # Diske yazmayı beklemeden: az az gönderen devralınmış istek de düşsün.
                slot.ensure_current()
                received += len(chunk)
                if received > max_bytes:
                    raise StorageTooLargeError("Dosya çok büyük.")
                buffer.extend(chunk)
                if len(buffer) >= _WRITE_BUFFER_BYTES:
                    await run_in_threadpool(flush)
                    flushed = True
                    buffer.clear()
            if not received:
                raise StorageError("Boş dosya.")
            if buffer:
                await run_in_threadpool(flush)
            async with slot.uploads.commit:
                slot.ensure_current()
                size = tmp.stat().st_size
                os.replace(tmp, path)
                try:
                    await run_in_threadpool(complete, size)
                except Exception:
                    # Ayırması kalmamış ya da kotayı aşan dosya diskte tutulmaz.
                    self.delete(storage_path)
                    raise
        finally:
            tmp.unlink(missing_ok=True)
        return size

    def ensure_free_space(self, incoming_bytes: int) -> None:
        """Yükleme diski ayrılmış boş alanın altına düşürecekse reddet."""
        if self.min_free_bytes <= 0:
            return
        if shutil.disk_usage(self.root).free - incoming_bytes < self.min_free_bytes:
            logger.error("storage_low_disk_space incoming=%s", incoming_bytes)
            raise StorageFullError("Şu an yükleme yapılamıyor. Lütfen daha sonra tekrar dene.")

    def file_path(self, storage_path: str) -> Path | None:
        """Nesnenin diskteki yolu; dosya yoksa None."""
        parts = self.split(storage_path)
        if parts is None:
            return None
        try:
            path = self.resolve(*parts)
        except StorageError:
            return None
        return path if path.is_file() else None

    def exists(self, storage_path: str) -> bool:
        return self.file_path(storage_path) is not None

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
        Süreç çökmesinden kalan `.part` dosyaları da böylece toplanır.
        """
        try:
            bucket_root = (self.root / bucket).resolve()
        except OSError:
            return
        if not bucket_root.is_dir():
            return
        for path in bucket_root.rglob("*"):
            if not path.is_file():
                continue
            try:
                relative = path.relative_to(bucket_root).as_posix()
                yield f"{bucket}/{relative}", path.stat().st_mtime
            except (OSError, ValueError):
                continue
