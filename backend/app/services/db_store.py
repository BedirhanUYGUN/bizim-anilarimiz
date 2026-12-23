"""Uygulamanın üretim veri katmanı: PostgreSQL + disk tabanlı nesne deposu.

`StoreProtocol`u SQL üzerinden karşılar. İş kuralları (nudge limitleri, kapsül
durum geçişleri, bucket geçişleri, couple kapsamı kontrolleri) bu dosyada yaşar;
altındaki veri erişimi `_select` / `_insert_*` / `_update` / `_delete`
primitifleriyle, dosya erişimi `self.storage` üzerinden yapılır.
"""

from __future__ import annotations

import logging
import re
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import HTTPException
from psycopg import sql

from app.core.config import Settings
from app.core.observability import trace_public_methods
from app.schemas.common import CountdownCard, MemoryMediaFilter
from app.services.db import (
    Database,
    Gt,
    Gte,
    In,
    IsNull,
    Lte,
    NotEq,
    NotNull,
    build_order,
    build_select_list,
    build_where,
)
from app.services.memory_operations import (
    archived_memory_error,
    memory_request_hash,
    new_memory_media,
    proof_memory_error,
)
from app.services.restore_requests import (
    RESTORE_REQUEST_TTL,
    ensure_restore_request_allowed,
    restore_consent_not_needed_error,
    restore_consent_required_error,
    restore_request_not_found_error,
    restore_request_stale_error,
    restore_request_view,
)
from app.services.storage import ObjectStorage, StorageFullError, avatar_storage_path, storage_object_id
from app.services.store import (
    _ALLOWED_BUCKET_UPDATE_FIELDS,
    _ALLOWED_PROFILE_UPDATE_KEYS,
    _BUCKET_UPDATE_REQUIRED_FIELDS,
    MEMORY_COMMENT_HOURLY_CAP,
    MEMORY_MEDIA_MAX_TOTAL,
    NUDGE_DAILY_CAP_PER_COUPLE,
    NUDGE_PER_COUPLE_PER_MINUTE_CAP,
    NUDGE_PER_SENDER_PER_MINUTE_CAP,
    UPLOAD_RESERVATION_TTL,
    build_relationship_counter,
    compute_countdown,
    ensure_couple_storage_path,
    ensure_memory_media_paths,
    ensure_storage_quota,
    generate_invite_code,
    normalize_capsule_open_at,
    normalize_memory_search,
    public_member_view,
    upload_not_reserved_error,
)

logger = logging.getLogger(__name__)

# S-009 Faz 4: couple archive akışında storage object path prefix'i.
# Aktif couple path'i `{bucket}/{couple_id}/{uuid}-file.ext` formatında.
# Archive geçişinde `{bucket}/{ARCHIVED_PREFIX}{couple_id}/{uuid}-file.ext`
# formatına taşınır → ex-partner'ın cached signed URL'leri anında 404 verir
# (5dk TTL'den önce). Restore ters yönde rename eder.
_ARCHIVED_PATH_PREFIX = "archived-"


# S-001/S-007/S-013: filtrelerde kullanılan UUID dışı text alanları (token, code)
# için güvenli karakter seti. Sorgular parametreli kurulduğu için enjeksiyon
# yüzeyi zaten yok; bu whitelist beklenmedik biçimleri erken reddeden ek katman.
_SAFE_EQ_REGEX = re.compile(r"^[A-Za-z0-9_\-]+$")
# Karakter seti aynı; ek olarak başında/sonunda '.' veya '-' olmamalı ve
# herhangi bir yerde '..' literal'i bulunmamalı (path traversal defansif katmanı).
_FILE_NAME_REGEX = re.compile(r"^(?![.\-])[A-Za-z0-9._\-]{1,200}(?<![.\-])$")


def _safe_eq_value(value: str) -> str:
    """Filtre değerinde beklenen karakter seti dışını reddet.

    Pydantic schema'sı zaten girdiyi doğruluyor olsa bile, store seviyesinde
    ikinci kapı bekçisi olarak çalışır. Uyumsuz değer için 400 fırlatır.
    """
    if not isinstance(value, str) or not _SAFE_EQ_REGEX.match(value):
        raise HTTPException(status_code=400, detail="Geçersiz parametre değeri.")
    return value


def _safe_file_name(value: str) -> str:
    """Storage path'inde kullanılacak dosya adını doğrula.

    Whitelist regex'in yanı sıra `..` literal'ini açıkça reddederiz: pratikte
    `/` bu sete giremediği için traversal yapılamaz, ancak dosya adının kendisi
    `..` ya da `..foo` gibi anlamsız/şüpheli formlarda olmamalıdır.
    """
    if not isinstance(value, str) or not _FILE_NAME_REGEX.match(value) or ".." in value:
        raise HTTPException(status_code=400, detail="Geçersiz dosya adı.")
    return value


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def as_datetime(value: Any) -> datetime:
    """Zaman damgasını `datetime`a çevir.

    Sürücü `timestamptz` kolonlarını doğrudan `datetime` döndürür; ancak aynı
    yardımcı, dışarıdan (istek gövdesi, göç betiği) gelen ISO metinleri de
    kabul eder. Saat dilimi bilgisi yoksa UTC varsayılır.
    """
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def as_date(value: Any) -> date:
    """Tarihi `date`e çevir; `datetime` ya da ISO metin kabul eder."""
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return date.fromisoformat(str(value))


@trace_public_methods
class DatabaseStore:
    def __init__(self, settings: Settings, database: Database | None = None) -> None:
        self.settings = settings
        self.db = (
            database
            if database is not None
            else Database(
                settings.database_url,
                max_size=settings.db_pool_size,
                timeout=settings.db_timeout_seconds,
            )
        )
        self.storage = ObjectStorage(settings)
        # D5: redeem brute-force koruması. Kullanıcı başına son 1 saatteki
        # deneme timestamp'leri tutulur; 10'u aşan istekler 429 ile reddedilir.
        self._redeem_attempts: dict[str, list[datetime]] = {}

    # -----------------------------------------------------------------------
    # Sorgu primitifleri
    #
    # Store metodlarının veritabanına eriştiği tek yol burasıdır. Filtreler
    # `{"kolon": deger}` sözlüğüdür; düz değer eşitlik, `IsNull` / `NotNull` /
    # `NotEq(...)` / `Gte(...)` / `In([...])` diğer karşılaştırmalardır.
    # Tüm değerler parametre olarak geçer, hiçbir değer SQL metnine gömülmez.
    # -----------------------------------------------------------------------

    def _select(
        self,
        table: str,
        *,
        filters: dict[str, Any] | None = None,
        select: str = "*",
        order: str | None = None,
        limit: int | None = None,
        offset: int | None = None,
    ) -> list[dict[str, Any]]:
        where, params = build_where(filters)
        query = (
            sql.SQL("select {cols} from {table}").format(cols=build_select_list(select), table=sql.Identifier(table))
            + where
            + build_order(order)
        )
        if limit is not None:
            query = query + sql.SQL(" limit %s")
            params.append(int(limit))
        if offset:
            query = query + sql.SQL(" offset %s")
            params.append(int(offset))
        return self.db.fetch_all(query, params)

    # Geriye dönük ad: store metodları bu adı kullanıyor.
    _get_many = _select

    def _find_one(
        self,
        table: str,
        *,
        filters: dict[str, Any],
        select: str = "*",
        order: str | None = None,
    ) -> dict[str, Any] | None:
        rows = self._select(table, filters=filters, select=select, order=order, limit=1)
        return rows[0] if rows else None

    def _get_one(self, table: str, *, filters: dict[str, Any], select: str = "*") -> dict[str, Any]:
        row = self._find_one(table, filters=filters, select=select)
        if row is None:
            raise HTTPException(status_code=404, detail="Kayıt bulunamadı.")
        return row

    def _insert_one(self, table: str, payload: dict[str, Any], *, select: str = "*") -> dict[str, Any]:
        rows = self._insert_many(table, [payload], select=select)
        if not rows:
            raise HTTPException(status_code=500, detail="Kayıt oluşturulamadı.")
        return rows[0]

    def _insert_many(self, table: str, payload: list[dict[str, Any]], *, select: str = "*") -> list[dict[str, Any]]:
        if not payload:
            return []
        columns = list(payload[0].keys())
        for row in payload[1:]:
            if list(row.keys()) != columns:
                raise ValueError("Toplu insert'te tüm satırlar aynı kolonlara sahip olmalı.")

        placeholder = sql.SQL("({})").format(sql.SQL(", ").join(sql.Placeholder() * len(columns)))
        query = sql.SQL("insert into {table} ({cols}) values {vals} returning {ret}").format(
            table=sql.Identifier(table),
            cols=sql.SQL(", ").join(sql.Identifier(c) for c in columns),
            vals=sql.SQL(", ").join([placeholder] * len(payload)),
            ret=build_select_list(select),
        )
        params: list[Any] = []
        for row in payload:
            params.extend(row[c] for c in columns)
        return self.db.fetch_all(query, params)

    def _update(
        self,
        table: str,
        *,
        filters: dict[str, Any],
        payload: dict[str, Any],
        select: str = "*",
    ) -> list[dict[str, Any]]:
        """Filtreye uyan satırları güncelle ve güncellenenleri döndür.

        Filtre zorunludur: filtresiz `update` tüm tabloyu değiştirirdi.
        """
        if not filters:
            raise ValueError("Filtresiz update yapılamaz.")
        if not payload:
            return []
        assignments = sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(column)) for column in payload)
        where, where_params = build_where(filters)
        query = (
            sql.SQL("update {table} set ").format(table=sql.Identifier(table))
            + assignments
            + where
            + sql.SQL(" returning ")
            + build_select_list(select)
        )
        params = list(payload.values()) + where_params
        return self.db.fetch_all(query, params)

    def _patch_one(
        self,
        table: str,
        *,
        filters: dict[str, Any],
        payload: dict[str, Any],
        select: str = "*",
    ) -> dict[str, Any]:
        rows = self._update(table, filters=filters, payload=payload, select=select)
        if not rows:
            raise HTTPException(status_code=404, detail="Kayıt bulunamadı.")
        return rows[0]

    def _delete(self, table: str, *, filters: dict[str, Any], select: str = "id") -> list[dict[str, Any]]:
        """Filtreye uyan satırları sil ve silinenleri döndür.

        Filtre zorunludur: filtresiz `delete` tabloyu boşaltırdı.
        """
        if not filters:
            raise ValueError("Filtresiz delete yapılamaz.")
        where, params = build_where(filters)
        query = (
            sql.SQL("delete from {table}").format(table=sql.Identifier(table))
            + where
            + sql.SQL(" returning ")
            + build_select_list(select)
        )
        return self.db.fetch_all(query, params)

    def _count(self, table: str, *, filters: dict[str, Any] | None = None) -> int:
        where, params = build_where(filters)
        query = sql.SQL("select count(*) as n from {table}").format(table=sql.Identifier(table)) + where
        return int(self.db.fetch_value(query, params) or 0)

    def _db_now(self) -> datetime:
        """Süre kararlarının tek saati: API sunucusunun saati kaysa da tutarlıdır."""
        return self.db.fetch_value(sql.SQL("select clock_timestamp()"))

    def _lock_profiles(self, *profile_ids: str) -> None:
        """Kişileri transaction sonuna kadar kilitle; eşleşme ve kota kararları sıraya girer.

        Sıralı kilit kilitlenmeyi (deadlock) önler. `no key update`, bu kişilere
        FK ile bağlı yeni satırların yazılmasını engellemez.
        """
        self.db.fetch_all(
            sql.SQL("select id from profiles where id = any(%s) order by id for no key update"),
            [list(profile_ids)],
        )

    # -----------------------------------------------------------------------
    # Kimlik doğrulama
    #
    # `users` kimlik bilgisini, `profiles` uygulama verisini tutar; ikisi aynı
    # UUID'yi paylaşır. Token'ların kendisi hiçbir zaman saklanmaz, yalnızca
    # SHA-256 özetleri.
    # -----------------------------------------------------------------------

    def create_user(self, email: str, password_hash: str) -> dict[str, Any]:
        # Benzersizlik `lower(email)` indeksiyle veritabanında garanti altında;
        # ihlal 409'a çevrilir (bkz. app/services/db.py).
        return self._insert_one("users", {"email": email.strip(), "password_hash": password_hash})

    def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        return self.db.fetch_one(
            sql.SQL("select * from users where lower(email) = lower(%s) limit 1"),
            [email.strip()],
        )

    def get_user_by_id(self, user_id: str) -> dict[str, Any] | None:
        return self._find_one("users", filters={"id": user_id})

    def get_user_by_device_token(self, device_token: str) -> dict[str, Any] | None:
        """Cihazın kayıtlı bildirim jetonundan hesabı bul.

        Cihazın bu hesaba daha önce kaydedilmiş olması, kullanıcının o cihazda
        oturum açmış olduğunun kanıtıdır; hesap sahiplenme akışı buna dayanır.
        """
        return self.db.fetch_one(
            sql.SQL(
                "select u.* from device_tokens d join users u on u.id = d.profile_id "
                "where d.token = %s limit 1"
            ),
            [device_token],
        )

    def update_user(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        # updated_at trigger tarafından yazılır.
        return self._patch_one("users", filters={"id": user_id}, payload=payload)

    def create_refresh_token(
        self,
        user_id: str,
        token_hash: str,
        expires_at: datetime,
        user_agent: str | None = None,
        *,
        session_version: int | None = None,
    ) -> dict[str, Any]:
        with self.db.transaction():
            if session_version is not None:
                # Paylaşımlı kilit, şifre değişikliğiyle aynı anda süren bir girişin
                # iptalden sonra yeni oturum yazmasını engeller.
                current = self.db.fetch_value(
                    sql.SQL("select session_version from users where id = %s for share"), [user_id]
                )
                if current != session_version:
                    raise HTTPException(status_code=401, detail="Oturum geçersiz. Lütfen tekrar giriş yap.")
            return self._insert_one(
                "refresh_tokens",
                {
                    "user_id": user_id,
                    "token_hash": token_hash,
                    "expires_at": expires_at,
                    "user_agent": user_agent,
                },
            )

    def get_refresh_token(self, token_hash: str) -> dict[str, Any] | None:
        return self._find_one("refresh_tokens", filters={"token_hash": token_hash})

    def revoke_refresh_token(self, token_id: str, replaced_by: str | None = None) -> None:
        self._update(
            "refresh_tokens",
            filters={"id": token_id, "revoked_at": IsNull},
            payload={"revoked_at": utcnow(), "replaced_by": replaced_by},
            select="id",
        )

    def revoke_user_refresh_tokens(self, user_id: str) -> int:
        with self.db.transaction():
            # Önce kullanıcı satırı: bekleyen `create_refresh_token` bitince yazdığı
            # satır aşağıdaki güncellemede görünür.
            self.db.execute(
                sql.SQL("update users set session_version = session_version + 1 where id = %s"), [user_id]
            )
            rows = self._update(
                "refresh_tokens",
                filters={"user_id": user_id, "revoked_at": IsNull},
                payload={"revoked_at": utcnow()},
                select="id",
            )
        return len(rows)

    def create_email_token(self, user_id: str, purpose: str, token_hash: str, expires_at: datetime) -> dict[str, Any]:
        return self._insert_one(
            "auth_email_tokens",
            {
                "user_id": user_id,
                "purpose": purpose,
                "token_hash": token_hash,
                "expires_at": expires_at,
            },
        )

    def consume_email_token(self, token_hash: str, purpose: str) -> dict[str, Any] | None:
        """Token'ı tek adımda tüket.

        Kontrol ve işaretleme tek `update` içinde yapılır; iki eşzamanlı istek
        aynı bağlantıyı iki kez kullanamaz.
        """
        rows = self._update(
            "auth_email_tokens",
            filters={
                "token_hash": token_hash,
                "purpose": purpose,
                "consumed_at": IsNull,
                "expires_at": Gt(utcnow()),
            },
            payload={"consumed_at": utcnow()},
        )
        return rows[0] if rows else None

    def purge_expired_auth_tokens(self) -> int:
        removed = self._delete("refresh_tokens", filters={"expires_at": Lte(utcnow())})
        removed += self._delete("auth_email_tokens", filters={"expires_at": Lte(utcnow())})
        return len(removed)

    # -----------------------------------------------------------------------
    # Bakım işleri
    #
    # Eskiden pg_cron bu işleri veritabanının içinden çağırıyordu. Artık
    # scheduler container'ı `/internal/jobs/*` uçlarını tetikliyor; iş mantığı
    # aynı SQL fonksiyonlarında kalmaya devam ediyor.
    # -----------------------------------------------------------------------

    def queue_nostalgia_notifications(self, run_date: date) -> int:
        """Bir yıl önceki anılar için bildirim kuyruğa ekle; eklenen sayıyı döndür."""
        value = self.db.fetch_value(sql.SQL("select public.queue_nostalgia_notifications(%s)"), [run_date])
        return int(value or 0)

    def unlock_due_capsules(self, now: datetime | None = None) -> int:
        """Açılma zamanı gelen kapsülleri aç ve üyeleri bilgilendir.

        Dönen sayı, kuyruğa eklenen bildirim sayısıdır (kapsül sayısı değil).
        """
        value = self.db.fetch_value(sql.SQL("select public.unlock_due_future_capsules(%s)"), [now or utcnow()])
        return int(value or 0)

    def cleanup_expired_invites(self, retention_days: int = 7) -> int:
        """Süresi çoktan geçmiş, kabul edilmemiş davetleri sil."""
        value = self.db.fetch_value(sql.SQL("select public.cleanup_expired_pair_invites(%s)"), [retention_days])
        return int(value or 0)

    def cleanup_orphan_storage(self, older_than_hours: int = 24) -> int:
        """Hiçbir kayda bağlı olmayan eski dosyaları sil; silinen sayıyı döndür.

        Yükleme bileti alınıp kayıt oluşturulmadan bırakılan dosyalar burada
        toplanır. Yakın zamanda yüklenenlere dokunulmaz: bilet alıp yükleyen bir
        istemci kaydı birkaç saniye sonra oluşturur.

        Eskiden bu iş `cleanup_orphan_storage()` SQL fonksiyonuydu ve
        `storage.objects` tablosunu okuyordu; kendi depomuzda dosya listesi
        diskten geliyor.
        """
        referenced: set[str] = set()
        for row in self._select("memory_media", select="storage_path,thumbnail_path"):
            referenced.add(row["storage_path"])
            if row.get("thumbnail_path"):
                referenced.add(row["thumbnail_path"])
        for row in self._select("future_capsules", select="media_path"):
            if row.get("media_path"):
                referenced.add(row["media_path"])
        for row in self._select("profiles", select="avatar_url"):
            if row.get("avatar_url"):
                referenced.add(row["avatar_url"])

        cutoff = time.time() - older_than_hours * 3600
        removed = 0
        for bucket in (
            self.settings.storage_bucket_memories,
            self.settings.storage_bucket_capsules,
            self.settings.storage_bucket_bucket_proofs,
        ):
            for storage_path, modified_at in list(self.storage.iter_objects(bucket)):
                if storage_path in referenced or modified_at > cutoff:
                    continue
                if self._delete_storage_object(storage_path):
                    removed += 1
                    logger.info("orphan_storage_removed path=%s", storage_path)
        # Hiç yüklenmemiş ayırmaların dosyası yoktur; satırları burada toplanır.
        self._delete(
            "storage_uploads",
            filters={"completed_at": IsNull, "created_at": Lte(self._db_now() - timedelta(hours=older_than_hours))},
            select="object_id",
        )
        return removed

    def ensure_profile(self, user_id: str, email: str | None = None, full_name: str | None = None) -> dict[str, Any]:
        existing = self._find_one("profiles", filters={"id": user_id})
        if not existing:
            return self._insert_one(
                "profiles",
                {
                    "id": user_id,
                    "email": email,
                    "full_name": full_name,
                },
            )

        # S-012: profile takeover korumasi. ensure_profile sadece BOS alanlari
        # doldurur; mevcut email/full_name'i overwrite ETMEZ. /auth/session
        # body uzerinden user_id spoof denemesi var olan profili degistiremez.
        # InMemoryStore.ensure_profile ile parite.
        patch_payload: dict[str, Any] = {}
        if email and not existing.get("email"):
            patch_payload["email"] = email
        if full_name and not existing.get("full_name"):
            patch_payload["full_name"] = full_name
        if patch_payload:
            return self._patch_one("profiles", filters={"id": user_id}, payload=patch_payload)
        return existing

    def get_profile(self, user_id: str) -> dict[str, Any]:
        return self._get_one("profiles", filters={"id": user_id})

    def update_profile(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        # J1 + F2: boş PATCH'i ve şema dışı anahtarları (email, created_at gibi)
        # store seviyesinde reddet/temizle.
        if not payload:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        sanitized = {k: v for k, v in payload.items() if k in _ALLOWED_PROFILE_UPDATE_KEYS}
        if not sanitized:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        previous_avatar = None
        with self.db.transaction():
            if "avatar_url" in sanitized:
                # Eşzamanlı iki değişiklik aynı önceki fotoğrafı okumasın.
                self._lock_profiles(user_id)
                previous_avatar = avatar_storage_path(self.get_profile(user_id)["avatar_url"])
            profile = self._patch_one("profiles", filters={"id": user_id}, payload=sanitized)
        if previous_avatar and previous_avatar != avatar_storage_path(profile["avatar_url"]):
            self._delete_own_avatar(user_id, previous_avatar)
        return profile

    def _delete_own_avatar(self, user_id: str, storage_path: str) -> None:
        """Bırakılan profil fotoğrafını sil.

        Sahiplik kota kaydından okunur: `avatar_url` serbest metindir ve çift
        klasörü ortaktır, yol tek başına dosyanın bu kişiye ait olduğunu göstermez.
        Kaydı olmayan (0005 öncesi) dosyalara dokunulmaz.
        """
        filters = {"object_id": storage_object_id(storage_path), "profile_id": user_id}
        if self._find_one("storage_uploads", filters=filters, select="object_id"):
            self._delete_storage_object(storage_path)

    def delete_account(self, user_id: str) -> None:
        """F5 / KVKK — Hesap silme. Cascade temizlik (DatabaseStore).

        Akış (InMemoryStore.delete_account ile parite):
        1. Profil yoksa 404.
        2. Aktif couple varsa update_couple({status: archived}) çağrısı; bu
           couple_members.left_at'i set eder, S-009 storage rename'i tetikler.
           Karşı taraf restore_couple ile geri alabilir.
        3. Bu kullanıcının yazdığı tüm memories'i sil — DB cascade:
              memories → memory_media (cascade), memory_comments (cascade),
              notifications_log.related_memory_id (cascade, mig 18).
           ÖNEMLI: bucket_list_completions.proof_memory_id `on delete restrict`
           olduğu için önce ilişkili completion'ları silmek gerek.
        4. Pair invites (yarattığı/kabul ettiği): cascade `on delete cascade`
           FK üzerinden profiles silindiğinde otomatik silinir; ama burada
           proaktif olarak siliyoruz ki invitee email cleanup'ı garanti olsun.
        5. Push token'ları sil (device_tokens cascade ama explicit).
        6. Son olarak `users` satırını sil. `profiles.id -> users.id` FK'si
           `on delete cascade` olduğu için profil ve ona bağlı her şey
           (memory_comments, device_tokens, refresh_tokens, e-posta
           token'ları) aynı anda gider. Kimlik kaydı geride kalmaz.
        """
        # 1) Profil var mı?
        self.get_profile(user_id)  # raises 404 if missing.

        # 2) Aktif couple varsa archive.
        active_couple_id = self.get_active_couple_id(user_id)
        if active_couple_id:
            try:
                self.update_couple(user_id, {"status": "archived"})
            except HTTPException as exc:
                # Archive akışı best-effort: zaten 404 ise (race) skip et,
                # diğer hatalarda propagate.
                if exc.status_code != 404:
                    raise

        # 3) Bu kullanıcının yazdığı memories'i listele.
        authored = self._get_many(
            "memories",
            filters={"author_profile_id": user_id},
            select="id",
        )
        memory_ids = [row["id"] for row in authored]

        if memory_ids:
            # 3a) proof_memory_id restrict FK'yi temizle: bu memory'leri proof
            # olarak kullanan completion satırlarını sil. Cascade bucket
            # status'unu trigger ile planned'a sıfırlamaz; ama hesap silindiği
            # için bucket'lar partner'da görünmeye devam eder, completion
            # silinmesi sadece kanıtın yok olduğunu işaretler.
            in_filter = list(memory_ids)
            self._delete("bucket_list_completions", filters={"proof_memory_id": In(in_filter)})
            # 3b) Memory'leri sil. DB cascade memory_media, memory_comments,
            # notifications_log.related_memory_id (mig 18) ile beraber temizler.
            self._delete("memories", filters={"id": In(in_filter)})

        # 4) Pair invites — kullanıcının yarattığı veya kabul ettiği.
        # Tek `or` koşulu: filtre sözlüğü yalnızca `and` ürettiği için bu silme
        # doğrudan yazılır.
        self.db.execute(
            sql.SQL("delete from pair_invites where created_by_profile_id = %s or accepted_by_profile_id = %s"),
            [user_id, user_id],
        )

        # 5) Push token'ları sil.
        self._delete("device_tokens", filters={"profile_id": user_id})

        # Kendi yüklediği profil fotoğrafları. Yetim dosya temizliği avatarları kapsamaz;
        # sahiplik kota kaydından okunur, o da birazdan cascade ile gider.
        own_uploads = {
            row["object_id"]
            for row in self._get_many("storage_uploads", filters={"profile_id": user_id}, select="object_id")
        }
        avatar_paths = [
            path
            for path, _ in self.storage.iter_objects(self.settings.storage_bucket_avatars)
            if storage_object_id(path) in own_uploads
        ]

        # 6) Kimlik kaydını sil; profiles ve ona bağlı her şey cascade ile gider.
        self._delete("users", filters={"id": user_id})
        for path in avatar_paths:
            self.storage.delete(path)

    def register_device(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        # NOTE: Token formatı Pydantic DeviceTokenRequest pattern'i tarafından
        # whitelist'leniyor (Expo veya FCM/APNS formatı).
        existing = self._find_one("device_tokens", filters={"token": payload["token"]})
        if existing:
            # S-008: token hijack koruması. Token başka bir kullanıcıya aitse
            # `profile_id` overwrite ETMEYIZ — aksi halde saldırgan log/leak ile
            # ele geçirdiği push token'ı kendi hesabına bağlayıp kurbanın
            # bildirimlerini alabilir. Eski kullanıcı `unregister_device` ile
            # token'ı bırakana kadar yeni kullanıcıya yasak.
            if existing["profile_id"] != user_id:
                raise HTTPException(
                    status_code=409,
                    detail="Bu cihaz başka bir hesaba bağlı. Önce eski hesaptan çıkış yapın.",
                )
            # Aynı kullanıcı — token'ın platform/app_version meta verisini güncelle.
            return self._patch_one(
                "device_tokens",
                filters={"id": existing["id"]},
                payload={"profile_id": user_id, **payload, "updated_at": utcnow()},
            )
        return self._insert_one("device_tokens", {"profile_id": user_id, **payload})

    def unregister_device(self, user_id: str, token: str) -> None:
        # F3: Pydantic katmanı ExponentPushToken[...] veya FCM/APNS karakter
        # setini garantiler; store seviyesinde beklenen alfabe dışındaki
        # karakterler yine de reddedilir (defansif).
        if not isinstance(token, str) or not re.match(
            r"^(ExponentPushToken\[[A-Za-z0-9_\-]+\]|[A-Za-z0-9:_\-]{20,500})$",
            token,
        ):
            raise HTTPException(status_code=400, detail="Geçersiz cihaz tokenı.")
        # profile_id=eq.{user_id} koşulu kullanıcının yalnızca kendi token'ını
        # silebilmesini garantiler (S-013 defansif katman).
        self._delete("device_tokens", filters={"token": token, "profile_id": user_id})

    def get_active_couple_id(self, user_id: str) -> str | None:
        """Kullanıcının aktif couple'ının kimliği; yoksa None.

        Tek sorgu: ayrılmamış üyelik satırı ile couple'ın kendisi birleştirilir,
        böylece durumu `active` olmayan couple'lar baştan elenir.
        """
        row = self.db.fetch_one(
            sql.SQL(
                "select cm.couple_id from couple_members cm "
                "join couples c on c.id = cm.couple_id "
                "where cm.profile_id = %s and cm.left_at is null and c.status = 'active' "
                "limit 1"
            ),
            [user_id],
        )
        return row["couple_id"] if row else None

    def _get_partner_id(self, couple_id: str, user_id: str) -> str | None:
        members = self._get_many(
            "couple_members",
            filters={"couple_id": couple_id, "left_at": IsNull, "profile_id": NotEq(user_id)},
            select="profile_id",
        )
        return members[0]["profile_id"] if members else None

    def _get_partner_with_preferences(self, couple_id: str, user_id: str) -> dict[str, Any] | None:
        """B-027 — partner_id + bildirim tercihleri tek sorguda.

        Önceden iki ayrı round-trip (`_get_partner_id` + `get_profile`) yapılıyordu;
        bu hot path (her memory/bucket/capsule yazımında çağrılır) için fazladan
        gecikme. Tek join ile alınır. Partner yoksa None döner.

        Dönen sözlük, çağıranın beklediği biçimi korur: üst düzeyde
        `profile_id`, iç içe `profiles` anahtarında tercih alanları.
        """
        row = self.db.fetch_one(
            sql.SQL(
                "select cm.profile_id, "
                "  jsonb_build_object("
                "    'id', p.id,"
                "    'notification_enabled', p.notification_enabled,"
                "    'notify_nostalgia', p.notify_nostalgia,"
                "    'notify_capsules', p.notify_capsules,"
                "    'notify_memory_activity', p.notify_memory_activity,"
                "    'notify_bucket_activity', p.notify_bucket_activity"
                "  ) as profiles "
                "from couple_members cm "
                "join profiles p on p.id = cm.profile_id "
                "where cm.couple_id = %s and cm.left_at is null "
                "  and cm.profile_id is distinct from %s "
                "limit 1"
            ),
            [couple_id, user_id],
        )
        return row

    def _allows_notification(self, user_id: str, preference_key: str) -> bool:
        profile = self.get_profile(user_id)
        return bool(profile.get("notification_enabled", True)) and bool(profile.get(preference_key, True))

    def _create_partner_notification(
        self,
        *,
        couple_id: str,
        sender_id: str,
        preference_key: str,
        notification_type: str,
        title: str,
        body: str,
        related_memory_id: str | None = None,
        related_resource_id: str | None = None,
    ) -> dict[str, Any] | None:
        # B-027: partner + tercihleri tek embed query'de yükleyerek N+1'i azalt.
        # Eski yol: _get_partner_id + get_profile (2 round-trip). Yeni yol: tek
        # round-trip (partner row + inner profile join).
        partner_row = self._get_partner_with_preferences(couple_id, sender_id)
        if not partner_row:
            return None
        recipient_id = partner_row["profile_id"]
        profile = partner_row.get("profiles") or {}
        # Join'den gelen tercih sözlüğü; izin kontrolü inline.
        if not (bool(profile.get("notification_enabled", True)) and bool(profile.get(preference_key, True))):
            return None
        # B-015: deterministik dedupe_key. Önceden `{type}:{uuid}` her seferinde
        # benzersizdi → dedupe hiç çalışmıyordu. Artık couple + ilgili kaynak
        # kimliğiyle anahtarlıyoruz: aynı bucket/memory/capsule için partnera tek
        # bildirim gider. Kaynak yoksa "none" sabiti kullanılır.
        related_id = related_memory_id or related_resource_id or "none"
        dedupe_key = f"{notification_type}:{couple_id}:{related_id}"
        # Application-level idempotency check. DB'de `dedupe_key` UNIQUE constraint
        # var (migration 01); yarış durumunda benzersizlik ihlali sessizce yutulur.
        existing = self._find_one("notifications_log", filters={"dedupe_key": dedupe_key}, select="id")
        if existing:
            return None
        try:
            return self._insert_one(
                "notifications_log",
                {
                    "couple_id": couple_id,
                    "recipient_profile_id": recipient_id,
                    "type": notification_type,
                    "title": title,
                    "body": body,
                    "related_memory_id": related_memory_id,
                    "dedupe_key": dedupe_key,
                },
            )
        except HTTPException as exc:
            # 409 → race ile başka istek yazdı; idempotent davran.
            if exc.status_code != 409:
                raise
            return None

    def _get_profiles_by_ids(self, profile_ids: list[str]) -> list[dict[str, Any]]:
        if not profile_ids:
            return []
        id_list = list(profile_ids)
        return self._get_many("profiles", filters={"id": In(id_list)})

    def _public_members(self, couple_id: str, *, include_left: bool = False) -> list[dict[str, Any]]:
        """D-007 — `CoupleResponse.members` için public projeksiyon listesi.

        Active couple sorgularında `left_at IS NULL` filtresi uygulanır; archived
        couple görüntüleri (update_couple archive sonrası dönüş, restorable)
        için `include_left=True` ile tüm üyeler döner.
        """
        filters: dict[str, Any] = {"couple_id": couple_id}
        if not include_left:
            filters["left_at"] = IsNull
        members = self._get_many(
            "couple_members",
            filters=filters,
            select="profile_id,joined_at",
        )
        if not members:
            return []
        profiles = self._get_profiles_by_ids([m["profile_id"] for m in members])
        profiles_by_id = {p["id"]: p for p in profiles}
        return [
            public_member_view(
                profiles_by_id.get(m["profile_id"]),
                joined_at=m.get("joined_at"),
            )
            for m in members
            if profiles_by_id.get(m["profile_id"]) is not None
        ]

    def get_couple(self, user_id: str) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Aktif bağlantı bulunamadı.")

        couple = self._get_one("couples", filters={"id": couple_id})
        # D-007: Sadece public projeksiyon — email / notify_* alanları response'a sızmaz.
        return {**couple, "members": self._public_members(couple_id)}

    def create_pair_invite(
        self,
        user_id: str,
        invitee_email: str,
        attach_existing_memories: bool = False,
    ) -> dict[str, Any]:
        if self.get_active_couple_id(user_id):
            raise HTTPException(status_code=400, detail="Zaten aktif bir bağlantın var.")
        normalized_invitee = invitee_email.lower().strip()

        # B-008: kendine davet engeli.
        creator_profile = self._find_one("profiles", filters={"id": user_id}, select="email")
        creator_email = (creator_profile.get("email") if creator_profile else None) or ""
        creator_email = creator_email.lower().strip()
        if creator_email and creator_email == normalized_invitee:
            raise HTTPException(status_code=400, detail="Kendinize davet gönderemezsiniz.")
        # E-posta farklı yazılmış olabilir (case/whitespace); UID düzeyinde de kontrol.
        invitee_profile = self._find_one("profiles", filters={"email": normalized_invitee}, select="id")
        if invitee_profile and invitee_profile.get("id") == user_id:
            raise HTTPException(status_code=400, detail="Kendinize davet gönderemezsiniz.")

        # B-010 idempotency: aynı kullanıcı için kabul edilmemiş davet varsa onu
        # tazele. B-030: `expires_at gte now` filtresi KALDIRILDI; süresi dolmuş
        # ama kabul edilmemiş davet de bulunmalı. Aksi halde migration 18'deki
        # partial unique index (accepted_by_profile_id IS NULL, expiry koşulu yok)
        # yeni INSERT'i engeller → PostgREST 23505 → HTTP 409 ve kullanıcı temizlik
        # cron'una kadar yeni davet oluşturamaz. Satırı reuse edip code + expires_at
        # resetleyerek unique index çakışması olmadan taze geçerli kod üretilir.
        existing = self._find_one(
            "pair_invites",
            filters={"created_by_profile_id": user_id, "accepted_by_profile_id": IsNull},
            order="created_at.desc",
        )
        if existing:
            # B-021: idempotent çağrıda mevcut daveti yeni invitee_email ve
            # attach_existing_memories değeri ile günceller (kullanıcı UI'da
            # toggle'ı değiştirip aynı endpoint'i tekrar çağırabilir).
            patch_payload: dict[str, Any] = {
                "invitee_email": normalized_invitee,
                "attach_existing_memories": attach_existing_memories,
            }
            # B-031: code + expires_at YALNIZCA mevcut davet süresi dolmuşsa
            # tazelenir. Hâlâ geçerli davette kodu yeniden üretmek, kullanıcının
            # zaten paylaştığı kodu geçersiz kılar → eşleşme akışında regresyon.
            # B-030: süresi dolmuş kabul edilmemiş davet bu dalda reuse edilir;
            # böylece migration 18'deki partial unique index INSERT'i engellemez.
            existing_expires_at = as_datetime(existing["expires_at"])
            if existing_expires_at <= utcnow():
                patch_payload["code"] = generate_invite_code()
                patch_payload["expires_at"] = utcnow() + timedelta(hours=self.settings.invite_ttl_hours)
            return self._patch_one(
                "pair_invites",
                filters={"id": existing["id"]},
                payload=patch_payload,
            )

        invite = {
            "code": generate_invite_code(),
            "created_by_profile_id": user_id,
            "invitee_email": normalized_invitee,
            "attach_existing_memories": attach_existing_memories,
            "expires_at": utcnow() + timedelta(hours=self.settings.invite_ttl_hours),
        }
        return self._insert_one("pair_invites", invite)

    def recover_pair_invite(self, email: str) -> dict[str, Any]:
        normalized = email.lower().strip()
        invite = self._find_one(
            "pair_invites",
            filters={
                "invitee_email": normalized,
                "accepted_by_profile_id": IsNull,
                "expires_at": Gte(utcnow()),
            },
            select="code,expires_at",
            order="created_at.desc",
        )
        if not invite:
            raise HTTPException(status_code=404, detail="Bu e-posta için aktif davet bulunamadı.")
        return {"code": invite["code"], "expires_at": invite["expires_at"]}

    def redeem_pair_invite(self, user_id: str, code: str) -> dict[str, Any]:
        # D5: kullanıcı başına saatte 10 redeem girişimi sınırı (InMemoryStore parite).
        now = utcnow()
        window_start = now - timedelta(hours=1)
        attempts = [ts for ts in self._redeem_attempts.get(user_id, []) if ts >= window_start]
        if len(attempts) >= 10:
            self._redeem_attempts[user_id] = attempts
            raise HTTPException(
                status_code=429,
                detail="Çok fazla davet denemesi. Lütfen sonra tekrar dene.",
            )
        attempts.append(now)
        # Pencere kırpımından sonra liste her zaman dolu (en az `now` var); yine de
        # defansif: boşsa anahtarı düşürerek sözlüğün sınırsız büyümesini önle
        # (kullanıcı bir daha denemese bile eski boş liste kalmasın).
        if attempts:
            self._redeem_attempts[user_id] = attempts
        else:
            self._redeem_attempts.pop(user_id, None)
        if self.get_active_couple_id(user_id):
            raise HTTPException(status_code=400, detail="Zaten aktif bir bağlantın var.")

        # Pydantic schema 10-karakter alphanumeric upper kodu garantiliyor; defansif
        # olarak store seviyesinde de doğrula (S-001: text alanı eq.{} filtresine girer).
        safe_code = _safe_eq_value(code.upper())
        invite = self._find_one("pair_invites", filters={"code": safe_code})
        # S-005: enumeration oracle korumasını garantilemek için "geçersiz kod"
        # ailesindeki tüm dallar (yok / süresi dolmuş / kullanılmış /
        # creator zaten couple'a sahip / D4 race kaybı) tek generic 400 mesajına
        # maskelenir. Saldırgan status code veya detay üzerinden kodun durumunu
        # ayırt edemez. Self-redeem ayrı kalır: saldırgan zaten kendi kodunu
        # bildiği için enumeration sızıntısı oluşmaz. InMemoryStore ile parite.
        generic_invalid = HTTPException(status_code=400, detail="Geçersiz veya süresi dolmuş davet kodu.")
        if not invite:
            raise generic_invalid
        if invite["created_by_profile_id"] == user_id:
            raise HTTPException(status_code=400, detail="Kendi davetinizi kullanamazsınız.")
        if invite.get("accepted_by_profile_id"):
            raise generic_invalid
        if as_datetime(invite["expires_at"]) < utcnow():
            raise generic_invalid
        if self.get_active_couple_id(invite["created_by_profile_id"]):
            raise generic_invalid

        with self.db.transaction():
            # Kilit, aynı kişiyi içeren geri açma kabulüyle sıraya sokar; yukarıdaki
            # kontrolden sonra kurulmuş bir bağlantı burada görülür.
            self._lock_profiles(user_id, invite["created_by_profile_id"])
            if self.get_active_couple_id(user_id):
                raise HTTPException(status_code=400, detail="Zaten aktif bir bağlantın var.")
            if self.get_active_couple_id(invite["created_by_profile_id"]):
                raise generic_invalid

            # D4: Conditional PATCH'i atomic lock olarak kullan. Filtre
            # accepted_by_profile_id=is.null; iki concurrent çağrıdan yalnızca biri
            # boş satır görür. Boş array dönerse race kaybedilmiş demektir.
            claimed = self._update(
                "pair_invites",
                filters={"id": invite["id"], "accepted_by_profile_id": IsNull},
                payload={
                    "accepted_by_profile_id": user_id,
                    "accepted_at": utcnow(),
                },
            )
            if not claimed:
                # PATCH race kaybedildi: başka bir redeem bu davet üzerinde
                # accepted_by_profile_id'yi az önce doldurdu. S-005 maskeleme
                # gereği tek generic 400 mesajına döndürülür.
                raise generic_invalid

            couple = self._insert_one("couples", {"status": "active"})
            self._insert_many(
                "couple_members",
                [
                    {"couple_id": couple["id"], "profile_id": invite["created_by_profile_id"]},
                    {"couple_id": couple["id"], "profile_id": user_id},
                ],
                select="id,couple_id,profile_id",
            )
            # B-021 / S-018: solo anıların couple'a iliştirilmesi opt-in.
            # Davet sahibi create_pair_invite sırasında attach_existing_memories=True
            # set ettiyse aktarılır; aksi halde anılar kişisel kalır. InMemoryStore
            # ile parite (store.py:redeem_pair_invite). Migration 17 kolonu
            # default false ile sağlar; eski kayıtlar otomatik opt-out.
            if invite.get("attach_existing_memories"):
                self._attach_solo_memories_to_couple(invite["created_by_profile_id"], couple["id"])
        return self.get_couple(user_id)

    def _attach_solo_memories_to_couple(self, owner_id: str, couple_id: str) -> None:
        self._update(
            "memories",
            filters={"owner_profile_id": owner_id, "couple_id": IsNull},
            payload={"couple_id": couple_id, "updated_at": utcnow()},
        )

    def update_couple(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        # J1: boş PATCH no-op.
        if not payload:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=404, detail="Aktif bağlantı bulunamadı.")
        # Whitelist + skip-None sweep: relationship_start_date nullable (explicit
        # null ile temizlenebilir); status için None = "değiştirme".
        _allowed_keys = {"relationship_start_date", "status"}
        sanitized = {k: v for k, v in payload.items() if k in _allowed_keys and not (k == "status" and v is None)}
        # D1: active→archived geçişinde couple_members.left_at'i set et;
        # aksi halde unique index (profile_id where left_at is null) yeni bir
        # eşleşmeyi engeller.
        becoming_archived = sanitized.get("status") == "archived"
        updated = self._patch_one("couples", filters={"id": couple_id}, payload=sanitized)
        if becoming_archived:
            # Memory.created_at is generated by PostgreSQL. The privacy boundary
            # must use that same clock, even when the API host's clock differs.
            archived_at = self.db.fetch_value(sql.SQL("select clock_timestamp()"))
            self._update(
                "couple_members",
                filters={"couple_id": couple_id, "left_at": IsNull},
                payload={"left_at": archived_at},
            )
            # S-009 Faz 4: storage object rename → ex-partner'ın cached signed
            # URL'leri 5dk TTL beklemeden anında 404 verir. Best-effort: storage
            # hatası archive akışını yarıda kesmez (DB-first; loglanır).
            self._rename_couple_storage_paths(couple_id, archive=True)
        # D2: 'couples' satırının member_ids kolonu yok; üyeleri couple_members
        # üzerinden çözen get_couple'a delege ediyoruz. Archived'a geçişten sonra
        # get_couple 404 verir, bu yüzden archived path için satırı + üyeleri
        # ayrıca yüklüyoruz.
        if updated.get("status") == "archived":
            # D-007: archived dönüşte de public projeksiyon — left_at dolu üyeler
            # dahil (include_left=True) çünkü update sonrası get_couple 404 verir.
            return {
                **updated,
                "members": self._public_members(couple_id, include_left=True),
            }
        return self.get_couple(user_id)

    def _find_most_recent_archived_couple(self, user_id: str) -> dict[str, Any] | None:
        # En yeni archived couple: kullanıcının closed (left_at not null) membership
        # satırları arasından en son left_at'i seç, ardından couples satırını çek
        # ve status='archived' olduğunu doğrula.
        rows = self._get_many(
            "couple_members",
            filters={
                "profile_id": user_id,
                "left_at": NotNull,
            },
            order="left_at.desc",
            limit=1,
            select="couple_id,left_at",
        )
        if not rows:
            return None
        couple_id = rows[0]["couple_id"]
        couple = self._find_one("couples", filters={"id": couple_id})
        if not couple or couple.get("status") != "archived":
            return None
        return couple

    def _archived_couple_members(self, couple_id: str) -> list[dict[str, Any]]:
        # D-007: joined_at de seçiliyor — restorable / archive akışlarında
        # `PublicCoupleMember.joined_at` doldurmak için.
        return self._get_many(
            "couple_members",
            filters={"couple_id": couple_id},
            select="profile_id,left_at,joined_at",
        )

    def _profile_is_actively_paired_elsewhere(self, profile_id: str) -> bool:
        rows = self._get_many(
            "couple_members",
            filters={
                "profile_id": profile_id,
                "left_at": IsNull,
            },
            limit=1,
            select="couple_id",
        )
        return bool(rows)

    def _restore_rows(self, couple_id: str) -> list[dict[str, Any]]:
        return self._get_many("couple_restore_requests", filters={"couple_id": couple_id})

    def _find_restorable_couple(self, user_id: str) -> dict[str, Any] | None:
        """Bekleyen isteği olan çift (önce gelen istek), yoksa en son ayrılınan çift.

        Alıcı arada başkasıyla eşleşip ayrılmışsa en son çifti isteğin çifti
        değildir; istek yine de görünmeli ve yanıtlanabilmelidir.
        """
        couple = self.db.fetch_one(
            sql.SQL(
                "select c.* from couple_restore_requests r join couples c on c.id = r.couple_id "
                "where r.status = 'pending' and r.expires_at > clock_timestamp() and c.status = 'archived' "
                "  and %s in (r.requester_profile_id, r.responder_profile_id) "
                "order by (r.responder_profile_id = %s) desc, r.created_at limit 1"
            ),
            [user_id, user_id],
        )
        return couple or self._find_most_recent_archived_couple(user_id)

    def get_restorable_couple(self, user_id: str) -> dict[str, Any] | None:
        couple = self._find_restorable_couple(user_id)
        if not couple:
            return {
                "restorable": False,
                "archived_couple_id": None,
                "partner": None,
                "archived_at": None,
                "reason": "no_archived_couple",
                "requires_consent": False,
                "request": None,
            }
        couple_id = couple["id"]
        members = self._archived_couple_members(couple_id)
        partner_row = next((m for m in members if m["profile_id"] != user_id), None)
        partner_public: dict[str, Any] | None = None
        if partner_row:
            profiles = self._get_profiles_by_ids([partner_row["profile_id"]])
            # D-007: Ex-partner görünümü public projeksiyonla — email/notify_* sızmaz.
            partner_public = (
                public_member_view(profiles[0], joined_at=partner_row.get("joined_at")) if profiles else None
            )
        left_ats = [m.get("left_at") for m in members]
        archived_at = max((ts for ts in left_ats if ts), default=None)

        reason = None
        if self._profile_is_actively_paired_elsewhere(user_id):
            reason = "self_re_paired"
        elif partner_row and self._profile_is_actively_paired_elsewhere(partner_row["profile_id"]):
            reason = "partner_re_paired"
        return {
            "restorable": reason is None,
            "archived_couple_id": couple_id,
            "partner": partner_public,
            "archived_at": archived_at,
            "reason": reason,
            # Üyelik satırı hesapla birlikte silinir: satır varsa hesap da vardır.
            "requires_consent": partner_row is not None,
            "request": restore_request_view(self._restore_rows(couple_id), user_id, self._db_now()),
        }

    def _lock_restorable_couple(self, user_id: str) -> tuple[str, str | None]:
        """Çiftin üyelerini kilitle; `(couple_id, partner_id)` döndür. Transaction içinde çağrılır."""
        not_found = HTTPException(status_code=404, detail="Geri yüklenecek arşivlenmiş bağlantı yok.")
        couple = self._find_restorable_couple(user_id)
        if not couple:
            raise not_found
        couple_id = couple["id"]
        self._lock_profiles(*(member["profile_id"] for member in self._archived_couple_members(couple_id)))
        # Kilidi beklerken başka bir istek bağlantıyı açmış ya da hesap silinmiş olabilir.
        if self._get_one("couples", filters={"id": couple_id}, select="status")["status"] != "archived":
            raise not_found
        members = self._archived_couple_members(couple_id)
        return couple_id, next((m["profile_id"] for m in members if m["profile_id"] != user_id), None)

    def _ensure_not_paired_elsewhere(self, user_id: str, partner_id: str | None) -> None:
        if self._profile_is_actively_paired_elsewhere(user_id):
            raise HTTPException(
                status_code=409, detail="Şu an başka biriyle eşleşmişsin. Önce o bağlantıyı arşivle."
            )
        if partner_id and self._profile_is_actively_paired_elsewhere(partner_id):
            raise HTTPException(
                status_code=409, detail="Eski partnerin başka biriyle eşleşmiş, geri yüklenemez."
            )

    def _close_restore_request(self, couple_id: str, status: str, **actor: str) -> bool:
        """Bekleyen isteği sonuçlandır; `actor` isteğin hangi tarafı olunması gerektiğidir."""
        now = self._db_now()
        return bool(
            self._update(
                "couple_restore_requests",
                filters={"couple_id": couple_id, "status": "pending", "expires_at": Gt(now), **actor},
                payload={"status": status, "responded_at": now},
                select="id",
            )
        )

    def _reopen_couple(self, couple_id: str) -> None:
        # Kişisel anılar taşınmaz: ne ayrılık öncesi ne de ayrılık dönemi.
        self._update("couple_members", filters={"couple_id": couple_id}, payload={"left_at": None}, select="id")
        self._patch_one("couples", filters={"id": couple_id}, payload={"status": "active"}, select="id")

    def _restored_couple(self, user_id: str, couple_id: str) -> dict[str, Any]:
        # S-009 Faz 4: archive sırasında `archived-{couple_id}` prefix'ine
        # taşınmış storage path'leri ters yönde rename et. Dosya taşıma geri
        # alınamadığı için transaction bittikten sonra çalışır; best-effort'tur.
        self._rename_couple_storage_paths(couple_id, archive=False)
        return self.get_couple(user_id)

    def restore_couple(self, user_id: str) -> dict[str, Any]:
        with self.db.transaction():
            couple_id, partner_id = self._lock_restorable_couple(user_id)
            self._ensure_not_paired_elsewhere(user_id, partner_id)
            # Bu uç çift kimliği taşımaz: daha eski bir partnerin isteği, ekranda en son
            # ayrıldığı kişiyi gören kullanıcı adına kabul edilmesin.
            latest = self._find_most_recent_archived_couple(user_id)
            is_latest = latest is not None and latest["id"] == couple_id
            if not is_latest or (
                partner_id and not self._close_restore_request(couple_id, "accepted", responder_profile_id=user_id)
            ):
                raise restore_consent_required_error()
            self._reopen_couple(couple_id)
        return self._restored_couple(user_id, couple_id)

    def create_restore_request(self, user_id: str) -> dict[str, Any]:
        with self.db.transaction():
            couple_id, partner_id = self._lock_restorable_couple(user_id)
            self._ensure_not_paired_elsewhere(user_id, partner_id)
            if partner_id is None:
                raise restore_consent_not_needed_error()
            now = self._db_now()
            ensure_restore_request_allowed(self._restore_rows(couple_id), user_id, now)
            # Geriye kalan `pending` satırın süresi dolmuştur.
            self._update(
                "couple_restore_requests",
                filters={"couple_id": couple_id, "status": "pending"},
                payload={"status": "expired"},
                select="id",
            )
            self._insert_one(
                "couple_restore_requests",
                {
                    "couple_id": couple_id,
                    "requester_profile_id": user_id,
                    "responder_profile_id": partner_id,
                    "created_at": now,
                    "expires_at": now + RESTORE_REQUEST_TTL,
                },
            )
            return {
                **self.get_restorable_couple(user_id),
                "_email": {
                    "to": self._get_one("users", filters={"id": partner_id}, select="email")["email"],
                    "requester_name": self.get_profile(user_id).get("full_name"),
                },
            }

    def _close_incoming_request(self, user_id: str, couple_id: str, status: str) -> str:
        """Kullanıcıya bu çift için gelen isteği sonuçlandır; göndereni döndür. Transaction içinde çağrılır."""
        request = self._find_one(
            "couple_restore_requests",
            filters={"couple_id": couple_id, "responder_profile_id": user_id, "status": "pending"},
            select="requester_profile_id",
        )
        if request is None:
            raise restore_request_stale_error()
        requester_id = request["requester_profile_id"]
        self._lock_profiles(user_id, requester_id)
        # Kilidi beklerken istek kapanmış ya da bağlantı açılmış olabilir.
        couple = self._get_one("couples", filters={"id": couple_id}, select="status")
        if couple["status"] != "archived" or not self._close_restore_request(
            couple_id, status, requester_profile_id=requester_id, responder_profile_id=user_id
        ):
            raise restore_request_stale_error()
        return requester_id

    def accept_restore_request(self, user_id: str, archived_couple_id: str) -> dict[str, Any]:
        with self.db.transaction():
            requester_id = self._close_incoming_request(user_id, archived_couple_id, "accepted")
            # Hata, yukarıdaki kabulü de geri alır.
            self._ensure_not_paired_elsewhere(user_id, requester_id)
            self._reopen_couple(archived_couple_id)
        return self._restored_couple(user_id, archived_couple_id)

    def decline_restore_request(self, user_id: str, archived_couple_id: str) -> dict[str, Any]:
        with self.db.transaction():
            self._close_incoming_request(user_id, archived_couple_id, "declined")
            return self.get_restorable_couple(user_id)

    def cancel_restore_request(self, user_id: str) -> dict[str, Any]:
        with self.db.transaction():
            couple_id, _ = self._lock_restorable_couple(user_id)
            if not self._close_restore_request(couple_id, "cancelled", requester_profile_id=user_id):
                raise restore_request_not_found_error()
            return self.get_restorable_couple(user_id)

    def _normalize_memory(
        self,
        row: dict[str, Any],
        media: list[dict[str, Any]],
        comments: list[dict[str, Any]],
        signed_urls: dict[str, str | None] | None = None,
        *,
        viewer_id: str,
        active_couple_id: str | None,
    ) -> dict[str, Any]:
        memory_id = row["id"]
        # Çağıranlar yalnızca yetkili satırları verir: aktif çifte ait olmayan bir
        # çift anısı, görüntüleyenin eski bağlantısında kendi eklediği anıdır.
        archived = row.get("couple_id") is not None and row["couple_id"] != active_couple_id

        # B-018: signed_urls önceden batch oluşturulduysa lookup yap; aksi halde
        # geriye dönük uyumluluk için per-item çağrı (tek anı sorgusunda etkisiz).
        def _url(path: str | None) -> str | None:
            if not path:
                return None
            if signed_urls is not None and path in signed_urls:
                return signed_urls[path]
            return self._create_signed_url(path)

        return {
            "id": memory_id,
            "couple_id": row.get("couple_id"),
            "owner_id": row.get("owner_profile_id"),
            "author_id": row["author_profile_id"],
            "text": row.get("body"),
            "happened_at": row["happened_at"],
            "latitude": row.get("latitude"),
            "longitude": row.get("longitude"),
            "media": [
                {
                    "id": item["id"],
                    "storage_path": item["storage_path"],
                    "media_type": item["media_type"],
                    "thumbnail_path": item.get("thumbnail_path"),
                    "url": _url(item["storage_path"]),
                    "thumbnail_url": _url(item.get("thumbnail_path")),
                    "created_at": item["created_at"],
                }
                for item in media
                if item["memory_id"] == memory_id
            ],
            "comments": [
                {
                    "id": item["id"],
                    "memory_id": item["memory_id"],
                    "author_id": item["author_profile_id"],
                    "body": item["body"],
                    "created_at": item["created_at"],
                }
                for item in comments
                if item["memory_id"] == memory_id and (not archived or item["author_profile_id"] == viewer_id)
            ],
            "archived": archived,
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def _memory_related(self, memory_ids: list[str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        if not memory_ids:
            return [], []
        in_filter = list(memory_ids)
        # Deterministik medya sırası: `order` verilmezse PostgreSQL satırları
        # belirsiz sırada döndürür (okumalar arası değişebilir). Batch insert'te
        # created_at aynı olduğu için `id` tiebreaker eklenir: okumalar arası
        # stabil sıra garanti edilir; aynı batch içindeki sıra tanımsızdır
        # (created_at statement bazlı aynı, id uuid) — yükleme sırası garanti edilmez.
        media = self._get_many(
            "memory_media",
            filters={"memory_id": In(in_filter)},
            order="created_at.asc,id.asc",
        )
        # B-022: `order` artık `_get_many`'in ayrı parametresinde (filter dict'te
        # reserved keyword anti-pattern'i değil).
        comments = self._get_many(
            "memory_comments",
            filters={"memory_id": In(in_filter)},
            order="created_at.asc",
        )
        return media, comments

    def create_memory(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        with self.db.transaction():
            couple_id = self._locked_memory_scope(user_id)
            operation_id = payload.get("client_operation_id")
            request_hash = memory_request_hash("create", user_id, couple_id, payload)
            if operation_id:
                replay = self._claim_memory_write(user_id, str(operation_id), "create", request_hash, couple_id)
                if replay is not None:
                    return replay
            payload = {**payload, "media": new_memory_media([], payload.get("media", []))}
            result = self._create_memory(user_id, payload, couple_id=couple_id)
            if operation_id:
                self._update(
                    "memory_write_operations",
                    filters={"actor_profile_id": user_id, "operation_id": str(operation_id)},
                    payload={"memory_id": result["id"]},
                )
            return result

    def _locked_memory_scope(self, user_id: str) -> str | None:
        row = self.db.fetch_one(
            sql.SQL(
                "select cm.couple_id from couple_members cm join couples c on c.id=cm.couple_id "
                "where cm.profile_id=%s and cm.left_at is null and c.status='active' "
                "limit 1 for share of cm,c"
            ), [user_id],
        )
        return row["couple_id"] if row else None

    def _claim_memory_write(
        self, user_id: str, operation_id: str, kind: str, request_hash: str, couple_id: str | None
    ) -> dict[str, Any] | None:
        inserted = self.db.fetch_one(
            sql.SQL(
                "insert into memory_write_operations "
                "(actor_profile_id,operation_id,kind,request_hash,couple_id) values (%s,%s,%s,%s,%s) "
                "on conflict (actor_profile_id,operation_id) do nothing returning operation_id"
            ), [user_id, operation_id, kind, request_hash, couple_id],
        )
        if inserted:
            return None
        operation = self._get_one(
            "memory_write_operations", filters={"actor_profile_id": user_id, "operation_id": operation_id}
        )
        if operation["request_hash"] != request_hash:
            raise HTTPException(status_code=409, detail="Bu işlem kimliği farklı bir istek için kullanılmış.")
        if operation["memory_id"] is None:
            raise HTTPException(status_code=404, detail="Anı bulunamadı.")
        return self.get_memory(user_id, operation["memory_id"])

    def _create_memory(
        self, user_id: str, payload: dict[str, Any], *, couple_id: str | None
    ) -> dict[str, Any]:
        if not payload.get("text") and not payload.get("media"):
            raise HTTPException(status_code=400, detail="Bir anı için yazı ya da en az bir medya gerekli.")
        storage_scope_ids = [couple_id] if couple_id else [user_id]
        ensure_memory_media_paths(payload.get("media", []), scope_ids=storage_scope_ids)

        memory = self._insert_one(
            "memories",
            {
                "couple_id": couple_id,
                "owner_profile_id": user_id,
                "author_profile_id": user_id,
                "body": payload.get("text"),
                "happened_at": payload.get("happened_at") or utcnow(),
                "latitude": payload.get("latitude"),
                "longitude": payload.get("longitude"),
            },
        )
        media_payload = [
            {
                "memory_id": memory["id"],
                "storage_path": item["storage_path"],
                "media_type": item["media_type"],
                "thumbnail_path": item.get("thumbnail_path"),
            }
            for item in payload.get("media", [])
        ]
        if media_payload:
            self._insert_many("memory_media", media_payload)
        notification = None
        if couple_id:
            sender = self.get_profile(user_id)
            sender_name = sender.get("full_name") or "Partnerin"
            notification = self._create_partner_notification(
                couple_id=couple_id,
                sender_id=user_id,
                preference_key="notify_memory_activity",
                notification_type="memory_activity",
                title="Yeni anı paylaşıldı",
                body=f"{sender_name} yeni bir anı paylaştı.",
                related_memory_id=memory["id"],
            )
        result = self.get_memory(user_id, memory["id"])
        if notification:
            result["_notification"] = notification
        return result

    def list_memories(
        self, user_id: str, limit: int, offset: int, *,
        q: str | None = None, media_type: MemoryMediaFilter | None = None,
    ) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        conditions: list[sql.Composable] = []
        filter_params: list[Any] = []
        search = normalize_memory_search(q)
        if search:
            # Escape the explicit LIKE escape character too; user text is never SQL.
            literal = search.replace("!", "!!").replace("%", "!%").replace("_", "!_")
            conditions.append(sql.SQL("lower(translate(coalesce(m.body, ''), 'Iİ', 'ıi')) like %s escape '!'"))
            filter_params.append(f"%{literal}%")
        if media_type == "note":
            conditions.append(sql.SQL("coalesce(m.body, '') <> ''"))
            conditions.append(sql.SQL("not exists (select 1 from memory_media mm where mm.memory_id = m.id)"))
        elif media_type is not None:
            conditions.append(sql.SQL(
                "exists (select 1 from memory_media mm where mm.memory_id = m.id and mm.media_type::text = %s)"
            ))
            filter_params.append(media_type)
        scopes: list[tuple[sql.Composable, list[Any]]] = [
            (sql.SQL("m.couple_id is null and m.owner_profile_id = %s"), [user_id])
        ]
        if couple_id:
            scopes.append((sql.SQL("m.couple_id = %s"), [couple_id]))
        if archived_couple_ids := self._archived_couple_ids(user_id):
            own_archived = sql.SQL("m.author_profile_id = %s and m.couple_id = any(%s)")
            scopes.append((own_archived, [user_id, archived_couple_ids]))
        branches: list[sql.Composable] = []
        params: list[Any] = []
        for scope, scope_params in scopes:
            branch = sql.SQL("select m.* from memories m where ") + sql.SQL(" and ").join([scope, *conditions])
            # Each branch is disjoint. Its first limit+offset rows contain every possible
            # result in the merged page, and matching indexes can stop the scan early.
            branches.append(sql.SQL("({} order by m.happened_at desc, m.id desc limit %s)").format(branch))
            params.extend([*scope_params, *filter_params, limit + offset])
        query = (
            sql.SQL("select m.* from ({}) m order by m.happened_at desc, m.id desc limit %s offset %s")
            .format(sql.SQL(" union all ").join(branches))
        )
        params.extend([limit, offset])
        rows = self.db.fetch_all(query, params)
        memory_ids = [row["id"] for row in rows]
        media, comments = self._memory_related(memory_ids)
        # B-018: tüm media path'leri için tek batch signed URL çağrısı yap.
        # Önceden her item için 2 ayrı round-trip (storage + thumbnail) vardı.
        all_paths: list[str] = []
        for item in media:
            for column in ("storage_path", "thumbnail_path"):
                path = item.get(column)
                if path:
                    all_paths.append(path)
        signed_urls = self._create_signed_urls_batch(all_paths)
        return [
            self._normalize_memory(
                row, media, comments, signed_urls, viewer_id=user_id, active_couple_id=couple_id
            )
            for row in rows
        ]

    def _archived_couple_ids(self, user_id: str) -> list[str]:
        """Kullanıcının ayrıldığı çiftler. Bunlarda yalnızca kendi eklediği anıları görür."""
        rows = self.db.fetch_all(
            sql.SQL(
                "select cm.couple_id from couple_members cm join couples c on c.id = cm.couple_id "
                "where cm.profile_id = %s and cm.left_at is not null and c.status = 'archived'"
            ),
            [user_id],
        )
        return [row["couple_id"] for row in rows]

    def export_memories(self, user_id: str) -> tuple[list[dict[str, Any]], dict[str, Path]]:
        memories = self.list_memories(user_id, limit=100_000, offset=0)
        files: dict[str, Path] = {}
        for memory in memories:
            for item in memory["media"]:
                path = self.storage.file_path(item["storage_path"])
                if path is not None:
                    files[item["storage_path"]] = path
        return memories, files

    def _move_storage_object(self, bucket: str, from_path: str, to_path: str) -> bool:
        """Nesneyi bucket içinde taşı; `from_path`/`to_path` bucket'a görecelidir.

        S-009 Faz 4: couple arşivlendiğinde dosyalar `archived-` önekli klasöre
        taşınır, böylece eski partnerin elindeki imzalı bağlantılar TTL'i
        beklemeden 404 verir. Best-effort: hata durumunda False döner ve loglanır.
        """
        return self.storage.move(bucket, from_path, to_path)

    @staticmethod
    def _swap_couple_scope_in_path(storage_path: str, *, couple_id: str, archive: bool) -> str | None:
        """`{bucket}/{couple_id}/...` ↔ `{bucket}/{ARCHIVED_PREFIX}{couple_id}/...`.

        `archive=True`: aktif → arşiv prefix. `archive=False`: arşiv → aktif.
        Path beklenen formatta değilse None döner (defansif; çağıran atlar).
        """
        if not storage_path:
            return None
        bucket, _, object_path = storage_path.partition("/")
        if not bucket or not object_path:
            return None
        first_segment, _, remainder = object_path.partition("/")
        if not remainder:
            return None
        if archive:
            if first_segment != couple_id:
                return None
            new_first = f"{_ARCHIVED_PATH_PREFIX}{couple_id}"
        else:
            expected = f"{_ARCHIVED_PATH_PREFIX}{couple_id}"
            if first_segment != expected:
                return None
            new_first = couple_id
        return f"{bucket}/{new_first}/{remainder}"

    def _rename_couple_storage_paths(self, couple_id: str, *, archive: bool) -> None:
        """S-009 Faz 4 — couple archive/restore akışında storage object'leri rename eder.

        Strateji (best-effort, storage-first):
        1. memory_media + future_capsules satırlarını oku (bu couple'a ait).
        2. Her satır için yeni path hesapla.
        3. Storage move'u önce dene.
           - Move başarılıysa DB'yi yeni path ile UPDATE et.
           - Move başarısızsa o satırı atla (DB güncellenmez); storage ve DB
             tutarlı kalır — sadece rename gerçekleşmemiş olur.
        4. DB UPDATE başarısızsa (storage move sonrası nadir durum) hata loglanır,
           diğer satırlar için devam edilir. Bu durumda storage yeni path'te,
           DB eski path'te kalır; signed URL üretimi 404 döner. Manuel temizlik
           veya kullanıcı yeniden yükleme gerekebilir.

        Archive akışı her durumda tamamlanır (500 dönmez). Rename eksikliği
        signed URL katmanında (5dk TTL) ek güvenceyle maskelenir.
        """
        # Bu couple'a ait tüm memory_media path'leri.
        memories = self._get_many(
            "memories",
            filters={"couple_id": couple_id},
            select="id",
        )
        memory_ids = [row["id"] for row in memories]
        media_rows: list[dict[str, Any]] = []
        if memory_ids:
            in_filter = list(memory_ids)
            media_rows = self._get_many(
                "memory_media",
                filters={"memory_id": In(in_filter)},
                select="id,storage_path,thumbnail_path",
            )
        # Capsule media path'leri.
        capsule_rows = self._get_many(
            "future_capsules",
            filters={"couple_id": couple_id},
            select="id,media_path",
        )

        # memory_media: storage_path + thumbnail_path her ikisi de rename edilir.
        for row in media_rows:
            update_payload: dict[str, Any] = {}
            for column in ("storage_path", "thumbnail_path"):
                old_path = row.get(column)
                new_path = self._swap_couple_scope_in_path(old_path, couple_id=couple_id, archive=archive)
                if not new_path or new_path == old_path:
                    continue
                # Storage-first: move başarısız → bu kolonu atla, DB güncellenmez.
                bucket, _, old_object = old_path.partition("/")
                _, _, new_object = new_path.partition("/")
                if not self._move_storage_object(bucket, old_object, new_object):
                    logger.warning(
                        "storage_move_skipped_db_not_updated table=memory_media id=%s column=%s old=%s new=%s",
                        row["id"],
                        column,
                        old_path,
                        new_path,
                    )
                    continue
                update_payload[column] = new_path
            if not update_payload:
                continue
            # Storage move(lar) başarılı; DB'yi güncelle.
            try:
                self._patch_one(
                    "memory_media",
                    filters={"id": row["id"]},
                    payload=update_payload,
                )
            except HTTPException as exc:
                logger.error(
                    "storage_moved_but_db_update_failed table=memory_media id=%s payload=%s error=%s",
                    row["id"],
                    update_payload,
                    exc.detail,
                )

        # future_capsules: yalnızca media_path (opsiyonel) rename edilir.
        for row in capsule_rows:
            old_path = row.get("media_path")
            if not old_path:
                continue
            new_path = self._swap_couple_scope_in_path(old_path, couple_id=couple_id, archive=archive)
            if not new_path or new_path == old_path:
                continue
            # Storage-first: move başarısız → satırı atla, DB güncellenmez.
            bucket, _, old_object = old_path.partition("/")
            _, _, new_object = new_path.partition("/")
            if not self._move_storage_object(bucket, old_object, new_object):
                logger.warning(
                    "storage_move_skipped_db_not_updated table=future_capsules id=%s old=%s new=%s",
                    row["id"],
                    old_path,
                    new_path,
                )
                continue
            # Storage move başarılı; DB'yi güncelle.
            try:
                self._patch_one(
                    "future_capsules",
                    filters={"id": row["id"]},
                    payload={"media_path": new_path},
                )
            except HTTPException as exc:
                logger.error(
                    "storage_moved_but_db_update_failed table=future_capsules id=%s old=%s new=%s error=%s",
                    row["id"],
                    old_path,
                    new_path,
                    exc.detail,
                )

    def get_memory(self, user_id: str, memory_id: str) -> dict[str, Any]:
        row = self._get_one("memories", filters={"id": memory_id})
        active_couple_id = self.get_active_couple_id(user_id)
        is_couple_memory = row.get("couple_id") and row["couple_id"] == active_couple_id
        is_solo_owner_memory = row.get("couple_id") is None and row.get("owner_profile_id") == user_id
        is_own_archived_memory = (
            not is_couple_memory
            and row["author_profile_id"] == user_id
            and row.get("couple_id") in self._archived_couple_ids(user_id)
        )
        if not (is_couple_memory or is_solo_owner_memory or is_own_archived_memory):
            raise HTTPException(status_code=403, detail="Bu anıya erişemezsin.")
        media, comments = self._memory_related([memory_id])
        # B-018: tek anı için bile batch kullan — storage/thumbnail aynı çağrıda.
        all_paths: list[str] = []
        for item in media:
            for column in ("storage_path", "thumbnail_path"):
                path = item.get(column)
                if path:
                    all_paths.append(path)
        signed_urls = self._create_signed_urls_batch(all_paths)
        return self._normalize_memory(
            row, media, comments, signed_urls, viewer_id=user_id, active_couple_id=active_couple_id
        )

    def _writable_memory(self, user_id: str, memory_id: str) -> dict[str, Any]:
        memory = self.get_memory(user_id, memory_id)
        if memory["archived"]:
            raise archived_memory_error()
        return memory

    def delete_memory(self, user_id: str, memory_id: str) -> bool:
        with self.db.transaction():
            # Kilit, bağlantının bu sırada geri açılmasını bekletir: `archived` kararı
            # silme bitene kadar geçerli kalır.
            self._lock_profiles(user_id)
            try:
                memory = self.get_memory(user_id, memory_id)
            except HTTPException as exc:
                if exc.status_code in {403, 404}:
                    return False
                raise
            # RLS migration 06 ile simetri: silme yetkisi yalnızca yazara aittir.
            # Service role RLS'i bypass ettiği için bu kontrolü uygulama katmanında
            # tekrar uyguluyoruz; aksi halde herhangi bir couple üyesi silebilir.
            if memory["author_id"] != user_id:
                raise HTTPException(
                    status_code=403,
                    detail="Bu anıyı sadece oluşturan kişi silebilir.",
                )
            if memory["archived"]:
                # Eski bağlantıda hedef artık geri alınamaz; kanıt satırı burada silinir,
                # trigger hedefi "planned" durumuna döndürür.
                self._delete("bucket_list_completions", filters={"proof_memory_id": memory_id}, select="id")
            try:
                deleted = self._delete("memories", filters={"id": memory_id}, select="id")
            except HTTPException as exc:
                # Anıya `on delete restrict` ile bağlı tek kayıt hedef kanıtıdır.
                if exc.status_code == 409:
                    raise proof_memory_error() from exc
                raise
        # B-019: GDPR uyumluluğu — DB satırı silindikten sonra storage objelerini
        # de temizle. Best-effort: storage hatası DB silmeyi engellemez (DB-first
        # tutarlılık; orphan storage cleanup cron'u nightly olarak çalışır).
        storage_paths: list[str] = []
        for item in memory.get("media", []):
            for column in ("storage_path", "thumbnail_path"):
                path = item.get(column)
                if path:
                    storage_paths.append(path)
        if deleted:
            for storage_path in storage_paths:
                self._delete_storage_object(storage_path)
        return bool(deleted)

    def _delete_storage_object(self, storage_path: str) -> bool:
        """B-019 — best-effort nesne silme. Hata durumunda False döner ve loglanır.

        Kota satırı yalnızca dosya gerçekten vardıysa silinir: aynı UUID'yi taşıyan
        uydurma bir yol, duran bir dosyayı kotadan düşüremez.
        """
        existed = self.storage.exists(storage_path)
        if not self.storage.delete(storage_path):
            return False
        object_id = storage_object_id(storage_path)
        if existed and object_id:
            self._delete("storage_uploads", filters={"object_id": object_id}, select="object_id")
        return True

    def update_memory(self, user_id: str, memory_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        # J1: boş PATCH no-op.
        if not payload:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        # delete_memory ile simetri: cross-couple / non-existent durumları 404'e
        # maskele ki erişim yetkisi olmayan kullanıcıya anı varlığı sızmasın.
        try:
            memory = self._writable_memory(user_id, memory_id)
        except HTTPException as exc:
            if exc.status_code in {403, 404}:
                raise HTTPException(status_code=404, detail="Anı bulunamadı.") from None
            raise
        if memory["author_id"] != user_id:
            raise HTTPException(
                status_code=403,
                detail="Bu anıyı sadece oluşturan kişi düzenleyebilir.",
            )
        # Whitelist + explicit-null pass-through: text/latitude/longitude
        # nullable; happened_at datetime olarak geçer.
        column_map = {
            "text": "body",
            "happened_at": "happened_at",
            "latitude": "latitude",
            "longitude": "longitude",
        }
        update_payload: dict[str, Any] = {}
        for key in column_map:
            if key in payload:
                value = payload[key]
                update_payload[column_map[key]] = value
        if update_payload:
            update_payload["updated_at"] = utcnow()
            self._patch_one(
                "memories",
                filters={"id": memory_id},
                payload=update_payload,
            )
        return self.get_memory(user_id, memory_id)

    def add_comment(self, user_id: str, memory_id: str, body: str) -> dict[str, Any]:
        self._writable_memory(user_id, memory_id)
        # B-012: per-memory hourly comment cap (InMemoryStore parite).
        threshold = utcnow() - timedelta(hours=1)
        recent = self._get_many(
            "memory_comments",
            filters={
                "memory_id": memory_id,
                "created_at": Gte(threshold),
            },
            limit=MEMORY_COMMENT_HOURLY_CAP,
            select="id",
        )
        if len(recent) >= MEMORY_COMMENT_HOURLY_CAP:
            raise HTTPException(
                status_code=429,
                detail="Bu anıya çok sık yorum yapılıyor. Lütfen biraz bekle.",
            )
        comment = self._insert_one(
            "memory_comments",
            {
                "memory_id": memory_id,
                "author_profile_id": user_id,
                "body": body,
            },
        )
        return {
            "id": comment["id"],
            "memory_id": comment["memory_id"],
            "author_id": comment["author_profile_id"],
            "body": comment["body"],
            "created_at": comment["created_at"],
        }

    def delete_memory_comment(self, user_id: str, memory_id: str, comment_id: str) -> None:
        """A9 — Yorum silme. Couple üyeliği erişim için gerek, ama yazar dışında
        kimse silemez. RLS şu an memory_comments için DELETE policy'si tanımlı
        değil (mig 13 missing_delete_rls); service role bypass eder. Bu yüzden
        app-layer authorisation kritik.
        """
        # Erişim kontrolü (404 cross-couple, 403 solo memory).
        self._writable_memory(user_id, memory_id)
        comment = self._find_one(
            "memory_comments",
            filters={"id": comment_id, "memory_id": memory_id},
            select="id,memory_id,author_profile_id",
        )
        if not comment:
            raise HTTPException(status_code=404, detail="Yorum bulunamadı.")
        if comment.get("author_profile_id") != user_id:
            raise HTTPException(
                status_code=403,
                detail="Bu yorumu sadece yazan kişi silebilir.",
            )
        self._delete("memory_comments", filters={"id": comment_id, "memory_id": memory_id})

    def add_memory_media(
        self, user_id: str, memory_id: str, media: list[dict[str, Any]], *, client_operation_id: str | None = None
    ) -> dict[str, Any]:
        with self.db.transaction():
            couple_id = self._locked_memory_scope(user_id)
            request_hash = memory_request_hash("append", user_id, couple_id, {"media": media}, memory_id)
            if client_operation_id:
                replay = self._claim_memory_write(user_id, str(client_operation_id), "append", request_hash, couple_id)
                if replay is not None:
                    return replay
            self.db.fetch_one(sql.SQL("select id from memories where id=%s for update"), [memory_id])
            result = self._add_memory_media(user_id, memory_id, media)
            if client_operation_id:
                self._update(
                    "memory_write_operations",
                    filters={"actor_profile_id": user_id, "operation_id": str(client_operation_id)},
                    payload={"memory_id": memory_id},
                )
            return result

    def _add_memory_media(self, user_id: str, memory_id: str, media: list[dict[str, Any]]) -> dict[str, Any]:
        memory = self._writable_memory(user_id, memory_id)  # access check + 403/404
        storage_scope_ids = [memory["couple_id"]] if memory.get("couple_id") else [user_id]
        ensure_memory_media_paths(media, scope_ids=storage_scope_ids)
        media = new_memory_media(memory.get("media", []), media)
        # B-011: per-memory toplam media count limiti (InMemoryStore parite).
        if len(memory.get("media", [])) + len(media) > MEMORY_MEDIA_MAX_TOTAL:
            raise HTTPException(
                status_code=400,
                detail=f"Bir anıda en fazla {MEMORY_MEDIA_MAX_TOTAL} medya olabilir.",
            )
        payload = [
            {
                "memory_id": memory_id,
                "storage_path": item["storage_path"],
                "media_type": item["media_type"],
                "thumbnail_path": item.get("thumbnail_path"),
            }
            for item in media
        ]
        self._insert_many("memory_media", payload)
        return self.get_memory(user_id, memory_id)

    def delete_memory_media(self, user_id: str, memory_id: str, media_id: str) -> dict[str, Any]:
        self._writable_memory(user_id, memory_id)

        # Issue 10 guard: bu memory bir bucket_list_completions kanıtı mı?
        # Eğer öyleyse ve silinmek istenen photo bu memory'nin son photo'su ise → 409.
        completions = self._get_many(
            "bucket_list_completions",
            filters={"proof_memory_id": memory_id},
        )
        if completions:
            target = self._find_one("memory_media", filters={"id": media_id})
            if target and target.get("media_type") == "photo":
                remaining = self._get_many(
                    "memory_media",
                    filters={
                        "memory_id": memory_id,
                        "media_type": "photo",
                        "id": NotEq(media_id),
                    },
                )
                if not remaining:
                    raise HTTPException(
                        status_code=409,
                        detail="Bu fotoğraf bir hedefin kanıtı. Önce hedefi geri al ya da başka bir kanıt seç.",
                    )

        self._delete("memory_media", filters={"id": media_id, "memory_id": memory_id})
        return {"message": "Media deleted."}

    def memories_map(self, user_id: str) -> list[dict[str, Any]]:
        # Couple, solo ve eski bağlantı anıları tek sorguda birleşir:
        #   - couple dalı: couple_id = aktif couple
        #   - solo dalı:   owner = kullanıcı ve couple_id null
        #   - eski dal:    ayrıldığı couple'larda yazar = kullanıcı
        # Konumu olmayan anılar elenir; sıralama birleşimin tamamına uygulanır.
        couple_id = self.get_active_couple_id(user_id)
        scope = sql.SQL(
            "(couple_id = %s or (owner_profile_id = %s and couple_id is null) "
            "or (author_profile_id = %s and couple_id = any(%s)))"
        )
        params: list[Any] = [couple_id, user_id, user_id, self._archived_couple_ids(user_id)]
        rows = self.db.fetch_all(
            sql.SQL(
                "select id, body, happened_at, latitude, longitude from memories "
                "where {scope} and latitude is not null and longitude is not null "
                "order by happened_at desc limit 500"
            ).format(scope=scope),
            params,
        )
        return [
            {
                "memory_id": row["id"],
                "latitude": row["latitude"],
                "longitude": row["longitude"],
                "caption": row.get("body"),
                "happened_at": row["happened_at"],
            }
            for row in rows
        ]

    def _bucket_for_folder(self, folder: str) -> str:
        mapping = {
            "memories": self.settings.storage_bucket_memories,
            "avatars": self.settings.storage_bucket_avatars,
            "capsules": self.settings.storage_bucket_capsules,
            "bucket-proofs": self.settings.storage_bucket_bucket_proofs,
        }
        return mapping[folder]

    def _create_signed_urls_batch(self, storage_paths: list[str], expires_in: int = 300) -> dict[str, str | None]:
        """Birden çok nesne için imzalı indirme bağlantısı üret.

        İmzalama yerel bir HMAC hesabıdır; ağ çağrısı yoktur. Bu yüzden
        Supabase dönemindeki bucket bazlı gruplama ihtiyacı kalktı.
        """
        return self.storage.download_urls(storage_paths, expires_in)

    def _create_signed_url(self, storage_path: str | None, expires_in: int = 300) -> str | None:
        # S-009: TTL 5 dakika. Couple arşivlendiğinde ("Bağlantıyı Kes") eski
        # partnerin elindeki bağlantılar en geç bu süre içinde ölür; ayrıca
        # `update_couple` dosyaları `archived-` önekine taşıyarak anında
        # geçersizleştirir. İki katman birlikte çalışır.
        return self.storage.download_url(storage_path, expires_in)

    def _storage_usage(self, user_id: str, *, except_id: str | None = None) -> int:
        """Tamamlanmış yüklemeler ile bileti hâlâ geçerli ayırmaların toplam baytı."""
        return self.db.fetch_value(
            sql.SQL(
                "select coalesce(sum(bytes), 0)::bigint from storage_uploads "
                "where profile_id = %s and object_id is distinct from %s "
                "  and (completed_at is not null or created_at > clock_timestamp() - %s)"
            ),
            [user_id, except_id, UPLOAD_RESERVATION_TTL],
        )

    def get_upload_owner(self, storage_path: str) -> str:
        row = self._find_one(
            "storage_uploads", filters={"object_id": storage_object_id(storage_path)}, select="profile_id"
        )
        if row is None:
            raise upload_not_reserved_error()
        return row["profile_id"]

    def complete_upload(self, storage_path: str, size: int) -> None:
        object_id = storage_object_id(storage_path)
        owner_id = self.get_upload_owner(storage_path)
        try:
            with self.db.transaction():
                self._lock_profiles(owner_id)
                # Süresi dolan ayırma kotadan düştüğü için geç biten yükleme yeniden denetlenir.
                used = self._storage_usage(owner_id, except_id=object_id)
                ensure_storage_quota(self.settings.storage_quota_mb_per_user, used, size)
                completed = self._update(
                    "storage_uploads",
                    filters={"object_id": object_id},
                    payload={"bytes": size, "completed_at": self._db_now()},
                    select="object_id",
                )
                if not completed:
                    raise upload_not_reserved_error()
        except HTTPException as exc:
            if exc.status_code == 413:
                # Dosya da silinecek; aynı biletin önceki yüklemesi kotada kalmasın.
                self._delete("storage_uploads", filters={"object_id": object_id}, select="object_id")
            raise

    def create_upload_presign(
        self, user_id: str, file_name: str, folder: str, *, content_type: str, content_length: int
    ) -> dict[str, Any]:
        # S-007: file_name storage path'inde kullanılır; whitelist regex'e uy.
        safe_name = _safe_file_name(file_name)
        bucket = self._bucket_for_folder(folder)
        couple_id = self.get_active_couple_id(user_id) or user_id
        object_id = str(uuid4())
        storage_path = f"{bucket}/{couple_id}/{object_id}-{safe_name}"
        try:
            self.storage.ensure_free_space(content_length)
        except StorageFullError as exc:
            raise HTTPException(status_code=507, detail=str(exc)) from exc
        with self.db.transaction():
            self._lock_profiles(user_id)
            ensure_storage_quota(
                self.settings.storage_quota_mb_per_user, self._storage_usage(user_id), content_length
            )
            self._insert_one(
                "storage_uploads",
                {"object_id": object_id, "profile_id": user_id, "bytes": content_length},
                select="object_id",
            )
        ticket = self.storage.upload_ticket(storage_path, max_bytes=content_length, content_type=content_type)
        return {
            "upload_url": ticket["upload_url"],
            "storage_path": storage_path,
            "bucket": bucket,
            "token": ticket["token"],
            "expires_in_seconds": ticket["expires_in_seconds"],
        }

    def _normalize_bucket_item(self, item: dict[str, Any], completion: dict[str, Any] | None) -> dict[str, Any]:
        return {
            "id": item["id"],
            "couple_id": item["couple_id"],
            "type": item["type"],
            "title": item["title"],
            "description": item.get("description"),
            "target_date": item.get("target_date"),
            "latitude": item.get("latitude"),
            "longitude": item.get("longitude"),
            "status": item["status"],
            "created_by": item["created_by_profile_id"],
            "proof_memory_id": completion["proof_memory_id"] if completion else None,
            "completed_at": completion["completed_at"] if completion else None,
            "created_at": item["created_at"],
            "updated_at": item["updated_at"],
        }

    def list_bucket_items(self, user_id: str, limit: int = 50, offset: int = 0) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        items = self._get_many(
            "bucket_list_items",
            filters={
                "couple_id": couple_id,
            },
            order="created_at.desc",
            limit=limit,
            offset=offset,
        )
        if not items:
            return []
        completions = self._get_many(
            "bucket_list_completions",
            filters={"bucket_item_id": In([item["id"] for item in items])},
        )
        by_item = {completion["bucket_item_id"]: completion for completion in completions}
        return [self._normalize_bucket_item(item, by_item.get(item["id"])) for item in items]

    def create_bucket_item(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Önce partnerinle eşleş, sonra hedef ekle.")
        item = self._insert_one(
            "bucket_list_items",
            {
                "couple_id": couple_id,
                "created_by_profile_id": user_id,
                "type": payload["type"],
                "title": payload["title"],
                "description": payload.get("description"),
                "target_date": payload.get("target_date"),
                "latitude": payload.get("latitude"),
                "longitude": payload.get("longitude"),
            },
        )
        sender = self.get_profile(user_id)
        sender_name = sender.get("full_name") or "Partnerin"
        notification = self._create_partner_notification(
            couple_id=couple_id,
            sender_id=user_id,
            preference_key="notify_bucket_activity",
            notification_type="bucket_activity",
            title="Yeni hedef eklendi",
            body=f"{sender_name} yeni bir hedef ekledi.",
            related_resource_id=item["id"],
        )
        result = self._normalize_bucket_item(item, None)
        if notification:
            result["_notification"] = notification
        return result

    def _assert_bucket_transition(
        self,
        user_id: str,
        item_id: str,
        *,
        allowed_from: set[str],
        conflict_messages: dict[str, str],
    ) -> dict[str, Any]:
        item = self._get_one("bucket_list_items", filters={"id": item_id})
        if item["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="Bu hedefi düzenleyemezsin.")
        if item["status"] not in allowed_from:
            msg = conflict_messages.get(item["status"], "Bu durum geçişi yapılamaz.")
            raise HTTPException(status_code=409, detail=msg)
        return item

    def update_bucket_item(self, user_id: str, item_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        # J1: boş PATCH no-op.
        if not payload:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        item = self._get_one("bucket_list_items", filters={"id": item_id})
        if item["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="Bu hedefi düzenleyemezsin.")
        # B-014: merkezi whitelist (`_ALLOWED_BUCKET_UPDATE_FIELDS`) + required-key
        # set. Skip-None sweep: nullable alanlar explicit-null ile temizlenebilir;
        # type/title None ise "değiştirme". status alanı (state-machine) PATCH
        # yüzeyinden hariç.
        sanitized = {
            k: v
            for k, v in payload.items()
            if k in _ALLOWED_BUCKET_UPDATE_FIELDS and not (k in _BUCKET_UPDATE_REQUIRED_FIELDS and v is None)
        }
        if not sanitized:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        updated = self._patch_one("bucket_list_items", filters={"id": item_id}, payload=sanitized)
        completions = self._get_many("bucket_list_completions", filters={"bucket_item_id": item_id})
        return self._normalize_bucket_item(updated, completions[0] if completions else None)

    def complete_bucket_item(self, user_id: str, item_id: str, proof_memory_id: str) -> dict[str, Any]:
        item = self._assert_bucket_transition(
            user_id,
            item_id,
            allowed_from={"planned"},
            conflict_messages={
                "completed": "Bu hedef zaten tamamlandı.",
                "archived": "Arşivlenmiş hedef tamamlanamaz. Önce arşivden çıkar.",
            },
        )
        memory = self.get_memory(user_id, proof_memory_id)
        # B-016: proof memory couple_id eşleşmesi zorunlu (InMemoryStore parite).
        # Solo (couple_id=null) bir anı couple bucket item'ına kanıt yapılamaz.
        if memory.get("couple_id") != item["couple_id"]:
            raise HTTPException(
                status_code=400,
                detail="Kanıt anı bu bağlantıya ait olmalı. Önce anıyı bağlantıya aktar.",
            )
        if not any(media["media_type"] == "photo" for media in memory["media"]):
            raise HTTPException(status_code=400, detail="Hedefi tamamlamak için kanıt fotoğrafı gerekli.")
        completion = self._insert_one(
            "bucket_list_completions",
            {
                "bucket_item_id": item_id,
                "completed_by_profile_id": user_id,
                "proof_memory_id": proof_memory_id,
            },
        )
        updated = self._get_one("bucket_list_items", filters={"id": item_id})
        return self._normalize_bucket_item(updated, completion)

    def uncomplete_bucket_item(self, user_id: str, item_id: str) -> dict[str, Any]:
        self._assert_bucket_transition(
            user_id,
            item_id,
            allowed_from={"completed"},
            conflict_messages={
                "planned": "Bu hedef zaten planlı.",
                "archived": "Arşivlenmiş hedef geri alınamaz.",
            },
        )
        # Completion satırını sil; AFTER DELETE trigger parent status'u 'planned'a
        # sıfırlayacak. Defansif olarak app-layer'dan da status='planned' set
        # ediyoruz — trigger henüz deploy edilmemişse senkron kalmamızı sağlar
        # (idempotent: trigger varsa zaten 'planned' olur).
        self._delete("bucket_list_completions", filters={"bucket_item_id": item_id})
        updated = self._patch_one(
            "bucket_list_items",
            filters={"id": item_id},
            payload={"status": "planned"},
        )
        return self._normalize_bucket_item(updated, None)

    def archive_bucket_item(self, user_id: str, item_id: str) -> dict[str, Any]:
        self._assert_bucket_transition(
            user_id,
            item_id,
            allowed_from={"planned"},
            conflict_messages={
                "completed": "Tamamlanmış hedef arşivlenemez. Önce geri al.",
                "archived": "Bu hedef zaten arşivde.",
            },
        )
        updated = self._patch_one(
            "bucket_list_items",
            filters={"id": item_id},
            payload={"status": "archived"},
        )
        completions = self._get_many("bucket_list_completions", filters={"bucket_item_id": item_id})
        return self._normalize_bucket_item(updated, completions[0] if completions else None)

    def unarchive_bucket_item(self, user_id: str, item_id: str) -> dict[str, Any]:
        self._assert_bucket_transition(
            user_id,
            item_id,
            allowed_from={"archived"},
            conflict_messages={
                "planned": "Bu hedef zaten aktif.",
                "completed": "Tamamlanmış hedef geri yüklenmez.",
            },
        )
        updated = self._patch_one(
            "bucket_list_items",
            filters={"id": item_id},
            payload={"status": "planned"},
        )
        return self._normalize_bucket_item(updated, None)

    def delete_bucket_item(self, user_id: str, item_id: str) -> None:
        item = self._get_one("bucket_list_items", filters={"id": item_id})
        if item["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="Bu hedefi silemezsin.")
        self._delete("bucket_list_items", filters={"id": item_id})

    def list_special_dates(self, user_id: str, limit: int = 50, offset: int = 0) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        return self._get_many(
            "special_dates",
            filters={
                "couple_id": couple_id,
            },
            order="event_date.asc",
            limit=limit,
            offset=offset,
        )

    def create_special_date(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Önce partnerinle eşleş, sonra özel gün ekle.")
        return self._insert_one("special_dates", {"couple_id": couple_id, **payload})

    def update_special_date(self, user_id: str, date_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        # J1: boş PATCH no-op.
        if not payload:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        couple_id = self.get_active_couple_id(user_id)
        sd = self._get_one("special_dates", filters={"id": date_id})
        if sd["couple_id"] != couple_id:
            raise HTTPException(status_code=404, detail="Özel gün bulunamadı.")
        # B2 store-level cross-field validation: sadece event_date değişiyorsa
        # mevcut satırın category'sini referans alarak gelecekteki tarih hatasını yakala.
        effective_category = payload.get("category") if payload.get("category") is not None else sd["category"]
        raw_event_date = payload.get("event_date")
        if raw_event_date is None:
            effective_event_date = (
                as_date(sd["event_date"])
            )
        else:
            effective_event_date = (
                as_date(raw_event_date)
            )
        if effective_category in ("anniversary", "birthday") and effective_event_date > date.today():
            raise HTTPException(
                status_code=400,
                detail="Yıl dönümü ve doğum günü tarihi gelecekte olamaz.",
            )
        # Whitelist: SpecialDate alanlarının hiçbiri nullable değil → None = "değiştirme".
        _allowed_keys = {"title", "event_date", "category"}
        sanitized = {k: v for k, v in payload.items() if k in _allowed_keys and v is not None}
        if not sanitized:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        return self._patch_one("special_dates", filters={"id": date_id}, payload=sanitized)

    def delete_special_date(self, user_id: str, date_id: str) -> None:
        couple_id = self.get_active_couple_id(user_id)
        sd = self._get_one("special_dates", filters={"id": date_id})
        if sd["couple_id"] != couple_id:
            raise HTTPException(status_code=404, detail="Özel gün bulunamadı.")
        self._delete("special_dates", filters={"id": date_id})

    def _normalize_capsule(self, capsule: dict[str, Any], *, viewer_id: str, include_payload: bool) -> dict[str, Any]:
        status = capsule["status"]
        if status == "locked" and as_datetime(capsule["open_at"]) <= utcnow():
            status = "available"
        # Kontrat karar 1: kapsül kilitliyken oluşturan dışındaki üyeye `title`
        # ağ seviyesinde de None döner. InMemoryStore._capsule_view paritesi.
        is_creator = capsule.get("created_by_profile_id") == viewer_id
        title = capsule["title"] if (status != "locked" or is_creator) else None
        return {
            "id": capsule["id"],
            "title": title,
            "created_by_profile_id": capsule.get("created_by_profile_id"),
            "open_at": capsule["open_at"],
            "status": status,
            "media_path": capsule.get("media_path"),
            # S-011: DB kolonu `encrypted_payload` korunur (yanıltıcı ad geçmişten
            # kaldı); dış yüzeyde sade `payload` olarak sunulur.
            "payload": capsule["encrypted_payload"] if include_payload and status != "locked" else None,
            "created_at": capsule["created_at"],
        }

    def create_future_capsule(self, user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            raise HTTPException(status_code=400, detail="Önce partnerinle eşleş, sonra zaman kapsülü oluştur.")
        ensure_couple_storage_path(payload.get("media_path"), bucket="capsules", couple_id=couple_id)
        # S-011: API yüzeyinde sade `payload`, DB tarafında tarihsel `encrypted_payload`.
        # Schema `payload` alanını zorunlu kılar (min_length=8).
        body = payload["payload"]
        # Kontrat karar 2-3: gelen `open_at` (gün) oluşturanın tz'sinde 00:00 alınıp
        # UTC'ye çevrilir; min-date kontrolü (en erken yarın) burada uygulanır.
        creator = self.get_profile(user_id)
        open_at = normalize_capsule_open_at(payload["open_at"], creator.get("timezone"))
        db_row = {k: v for k, v in payload.items() if k != "payload"}
        db_row["encrypted_payload"] = body
        db_row["open_at"] = open_at
        capsule = self._insert_one(
            "future_capsules",
            {
                "couple_id": couple_id,
                "created_by_profile_id": user_id,
                **db_row,
            },
        )
        sender_name = creator.get("full_name") or "Partnerin"
        notification = self._create_partner_notification(
            couple_id=couple_id,
            sender_id=user_id,
            preference_key="notify_capsules",
            notification_type="capsule",
            title="Yeni zaman kapsülü",
            body=f"{sender_name} yeni bir zaman kapsülü hazırladı.",
            related_resource_id=capsule["id"],
        )
        result = self._normalize_capsule(capsule, viewer_id=user_id, include_payload=False)
        if notification:
            result["_notification"] = notification
        return result

    def list_future_capsules(self, user_id: str, limit: int = 50, offset: int = 0) -> list[dict[str, Any]]:
        couple_id = self.get_active_couple_id(user_id)
        if not couple_id:
            return []
        capsules = self._get_many(
            "future_capsules",
            filters={
                "couple_id": couple_id,
            },
            order="open_at.asc",
            limit=limit,
            offset=offset,
        )
        return [self._normalize_capsule(capsule, viewer_id=user_id, include_payload=False) for capsule in capsules]

    def unlock_future_capsule(self, user_id: str, capsule_id: str) -> dict[str, Any]:
        capsule = self._get_one("future_capsules", filters={"id": capsule_id})
        if capsule["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="Bu kapsülü açamazsın.")
        if as_datetime(capsule["open_at"]) > utcnow():
            raise HTTPException(status_code=400, detail="Kapsül henüz açılmaya hazır değil.")
        # İdempotent: zaten açılmışsa mevcut satırı dön (opened_at korunur).
        if capsule.get("status") == "opened":
            return self._normalize_capsule(capsule, viewer_id=user_id, include_payload=True)
        updated = self._patch_one(
            "future_capsules",
            filters={"id": capsule_id},
            payload={"status": "opened", "opened_at": utcnow()},
        )
        return self._normalize_capsule(updated, viewer_id=user_id, include_payload=True)

    def _assert_capsule_locked_for_mutation(self, capsule: dict[str, Any], *, viewer_id: str, action: str) -> None:
        """Kontrat karar 5 — InMemoryStore parite. open_at <= now() ise locked
        status DB'de kalsa bile "available" sayılır (normalize akışıyla uyumlu).
        Kontrat sırası: önce durum (açılmış/hazır → 409), sonra oluşturan (403)."""
        open_at = as_datetime(capsule["open_at"])
        effective_locked = capsule.get("status") == "locked" and open_at > utcnow()
        if not effective_locked:
            if action == "update":
                detail = "Açılmış veya açılmaya hazır kapsül düzenlenemez."
            else:
                detail = "Açılmış veya açılmaya hazır kapsül silinemez."
            raise HTTPException(status_code=409, detail=detail)
        if capsule.get("created_by_profile_id") != viewer_id:
            if action == "update":
                detail = "Bu kapsülü yalnızca oluşturan düzenleyebilir."
            else:
                detail = "Bu kapsülü yalnızca oluşturan silebilir."
            raise HTTPException(status_code=403, detail=detail)

    def update_future_capsule(self, user_id: str, capsule_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        """Kontrat karar 5 — Locked kapsülün title / open_at / media_path düzenlemesi
        (yalnızca oluşturan)."""
        if not payload:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        capsule = self._get_one("future_capsules", filters={"id": capsule_id})
        if capsule["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="Bu kapsülü düzenleyemezsin.")
        self._assert_capsule_locked_for_mutation(capsule, viewer_id=user_id, action="update")

        if "media_path" in payload:
            ensure_couple_storage_path(payload["media_path"], bucket="capsules", couple_id=capsule["couple_id"])
        _allowed_keys = {"title", "open_at", "media_path"}
        creator = self.get_profile(user_id)
        sanitized: dict[str, Any] = {}
        for key, value in payload.items():
            if key not in _allowed_keys:
                continue
            if value is None and key in {"title", "open_at"}:
                continue
            if key == "open_at":
                # Kontrat karar 2-3: yeni gün de oluşturanın tz'sinde 00:00 → UTC,
                # "en erken yarın" min-date kontrolüne tabi. ISO string saklanır.
                sanitized[key] = normalize_capsule_open_at(value, creator.get("timezone"))
                continue
            sanitized[key] = value
        if not sanitized:
            raise HTTPException(status_code=400, detail="Güncellenecek alan yok.")
        updated = self._patch_one("future_capsules", filters={"id": capsule_id}, payload=sanitized)
        return self._normalize_capsule(updated, viewer_id=user_id, include_payload=False)

    def delete_future_capsule(self, user_id: str, capsule_id: str) -> None:
        """Kontrat karar 5 — Locked kapsülü yalnızca oluşturan siler. Storage
        media_path varsa best-effort cleanup; storage hatası DB silmeyi
        engellemez (DB-first tutarlılık)."""
        capsule = self._get_one("future_capsules", filters={"id": capsule_id})
        if capsule["couple_id"] != self.get_active_couple_id(user_id):
            raise HTTPException(status_code=403, detail="Bu kapsülü silemezsin.")
        self._assert_capsule_locked_for_mutation(capsule, viewer_id=user_id, action="delete")
        media_path = capsule.get("media_path")
        self._delete("future_capsules", filters={"id": capsule_id})
        if media_path:
            self._delete_storage_object(media_path)

    def create_nudge(self, user_id: str) -> dict[str, Any]:
        couple = self.get_couple(user_id)
        partner_ids = [member["id"] for member in couple["members"] if member["id"] != user_id]
        if not partner_ids:
            raise HTTPException(status_code=400, detail="Dürtmek için partnerin gerekli.")
        minute_threshold = utcnow() - timedelta(minutes=1)
        sender_recent = self._get_many(
            "notifications_log",
            filters={
                "couple_id": couple["id"],
                "recipient_profile_id": partner_ids[0],
                "type": "think_of_you",
                "created_at": Gte(minute_threshold),
            },
            order="created_at.desc",
            limit=NUDGE_PER_SENDER_PER_MINUTE_CAP,
            select="id",
        )
        couple_recent = self._get_many(
            "notifications_log",
            filters={
                "couple_id": couple["id"],
                "type": "think_of_you",
                "created_at": Gte(minute_threshold),
            },
            order="created_at.desc",
            limit=NUDGE_PER_COUPLE_PER_MINUTE_CAP,
            select="id",
        )
        if (
            len(sender_recent) >= NUDGE_PER_SENDER_PER_MINUTE_CAP
            or len(couple_recent) >= NUDGE_PER_COUPLE_PER_MINUTE_CAP
        ):
            raise HTTPException(status_code=429, detail="Çok sık dürtüyorsun, biraz bekle.")
        # B-026: 24 saatlik couple başına dürtme tavanı. count exact endpoint
        # yerine PostgREST Range header'ı kullanılır; düşük trafikte tek round-trip
        # idiomatic kalıyor.
        daily_threshold = utcnow() - timedelta(hours=24)
        daily = self._get_many(
            "notifications_log",
            filters={
                "couple_id": couple["id"],
                "type": "think_of_you",
                "created_at": Gte(daily_threshold),
            },
            limit=NUDGE_DAILY_CAP_PER_COUPLE,
            select="id",
        )
        if len(daily) >= NUDGE_DAILY_CAP_PER_COUPLE:
            raise HTTPException(
                status_code=429,
                detail="Günlük dürtme limitine ulaşıldı. Yarın tekrar deneyebilirsin.",
            )
        sender = next((m for m in couple["members"] if m["id"] == user_id), None)
        notification = self._insert_one(
            "notifications_log",
            {
                "couple_id": couple["id"],
                "recipient_profile_id": partner_ids[0],
                "type": "think_of_you",
                "title": "Seni düşünüyorum",
                "body": f"{(sender.get('full_name') if sender else None) or 'Partnerin'} seni düşünüyor.",
                "dedupe_key": f"nudge:{uuid4()}",
            },
        )
        return {
            "id": notification["id"],
            "type": notification["type"],
            "title": notification["title"],
            "body": notification["body"],
            "created_at": notification["created_at"],
        }

    def get_user_push_tokens(self, user_id: str) -> list[str]:
        devices = self._get_many(
            "device_tokens",
            filters={"profile_id": user_id},
            select="token",
        )
        return [device["token"] for device in devices]

    def remove_push_token(self, token: str) -> None:
        # Expo DeviceNotRegistered vb. kalıcı hata dönen token'ı sil. token text
        # alanı eq.{} filtresine girer; S-001 defansif kaçışla güvenli kıl.
        safe_token = _safe_eq_value(token)
        self._delete("device_tokens", filters={"token": safe_token})

    def list_pending_notifications(self, limit: int = 50) -> list[dict[str, Any]]:
        return self._get_many(
            "notifications_log",
            filters={
                "delivered_at": IsNull,
            },
            order="created_at.asc",
            limit=limit,
        )

    def claim_notification(self, notification_id: str) -> bool:
        """At-most-once CLAIM: `PATCH ... delivered_at=now() WHERE id=X AND
        delivered_at IS NULL`. PostgREST etkilenen satırları döndürür; dönen
        liste boşsa bildirim zaten claim'lenmiş (başka dispatch aldı) → False.
        Bu, uzun dispatch sırasında ikinci cron'un aynı bildirimi yeniden
        göndermesini engeller (çift push koruması).
        """
        safe_id = _safe_eq_value(notification_id)
        rows = self._update(
            "notifications_log",
            filters={"id": safe_id, "delivered_at": IsNull},
            payload={"delivered_at": utcnow()},
            select="id",
        )
        if not rows:
            return False
        if isinstance(rows, list):
            return len(rows) > 0
        return True

    def mark_notification_delivered(self, notification_id: str) -> None:
        # Best-effort: bildirim cascade ile silinmiş olabilir (örn. ilişkili
        # memory/couple). allow_404 ile dispatch patlamasın.
        safe_id = _safe_eq_value(notification_id)
        self._update("notifications_log", filters={"id": safe_id}, payload={"delivered_at": utcnow()})

    def unmark_notification_delivered(self, notification_id: str) -> None:
        # Claim geri alma: geçici push hatasında bildirim yeniden pending'e döner.
        # Best-effort — kayıt silinmişse sessizce geç.
        safe_id = _safe_eq_value(notification_id)
        self._update("notifications_log", filters={"id": safe_id}, payload={"delivered_at": None})

    def build_dashboard(self, user_id: str) -> dict[str, Any]:
        try:
            couple = self.get_couple(user_id)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            rows = self._get_many(
                "memories",
                filters={
                    "owner_profile_id": user_id,
                    "couple_id": IsNull,
                },
                order="happened_at.desc",
                limit=1,
                offset=0,
            )
            return {
                "couple_id": None,
                "relationship_counter": None,
                "next_countdowns": [],
                "last_memory_preview": rows[0].get("body") if rows else None,
                "notifications": [],
            }
        couple_id = couple["id"]
        relationship_counter = None
        if couple.get("relationship_start_date"):
            start_date = as_date(couple["relationship_start_date"])
            # B-033 + yıl/ay/gün ayrıştırması: ortak helper, InMemoryStore ile aynı.
            relationship_counter = build_relationship_counter(start_date, utcnow())

        special_dates = self._get_many(
            "special_dates",
            filters={"couple_id": couple_id},
            order="event_date.asc",
        )
        today = date.today()
        next_countdowns: list[CountdownCard] = []
        for item in special_dates:
            normalized = {
                "title": item["title"],
                "category": item["category"],
                "event_date": as_date(item["event_date"]),
            }
            payload = compute_countdown(normalized, today)
            if payload is None:
                continue
            next_countdowns.append(CountdownCard(**payload))
        next_countdowns.sort(key=lambda card: card.days_until)
        rows = self._get_many(
            "memories",
            filters={
                "couple_id": couple_id,
            },
            order="happened_at.desc",
            limit=1,
            offset=0,
        )
        notifications = self._get_many(
            "notifications_log",
            filters={"recipient_profile_id": user_id},
            order="created_at.desc",
            limit=5,
        )
        return {
            "couple_id": couple_id,
            "relationship_counter": relationship_counter,
            "next_countdowns": next_countdowns[:5],
            "last_memory_preview": rows[0].get("body") if rows else None,
            "notifications": notifications,
        }
