"""PostgreSQL bağlantı havuzu ve sorgu yardımcıları.

Veritabanına yalnızca backend bağlanır; bu modül store katmanının altındaki tek
veri erişim yoludur. Store metodları senkron (`httpx.Client` döneminden kalan
sözleşme korunur), bu yüzden havuz da senkron `psycopg_pool.ConnectionPool`.

Sorgular her zaman parametreli kurulur. Tablo ve kolon adları kullanıcı
girdisinden gelmez; yine de kimlik olarak geçen her ad `psycopg.sql.Identifier`
ile alıntılanır, böylece string birleştirme kaynaklı enjeksiyon yüzeyi kalmaz.
"""

from __future__ import annotations

import asyncio
import logging
import re
import threading
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Iterable, Sequence

import psycopg
import psycopg.types.string
from fastapi import HTTPException
from psycopg import errors as pg_errors
from psycopg import sql
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

logger = logging.getLogger(__name__)


# Veritabanı kısıtları, uygulamanın iş kurallarının bir parçasıdır: benzersizlik
# ihlali "bu kayıt zaten var" demektir. Sürücü hatalarını burada HTTP
# sözleşmesine çeviriyoruz ki store katmanı tek bir hata tipiyle çalışsın.
# Veritabanının kendi metni (trigger mesajları dahil) İngilizcedir ya da kayıt
# değeri taşır; kullanıcıya dönmez, değerleri çıkarılıp loglanır.
_ERROR_STATUS: dict[type[Exception], int] = {
    pg_errors.UniqueViolation: 409,
    pg_errors.ForeignKeyViolation: 409,
    pg_errors.ExclusionViolation: 409,
    pg_errors.CheckViolation: 400,
    pg_errors.NotNullViolation: 400,
    pg_errors.RaiseException: 400,
    pg_errors.InvalidTextRepresentation: 400,
    pg_errors.NumericValueOutOfRange: 400,
    pg_errors.StringDataRightTruncation: 400,
}


_ERROR_DETAIL = {
    400: "Gönderilen bilgi geçerli değil. Kontrol edip tekrar dene.",
    409: "Bu işlem mevcut kayıtlarla çakışıyor. Yenileyip tekrar dene.",
}

# Tırnak içi ve `anahtar=değer` parçaları satır değeri taşıyabilir.
_LOGGED_VALUES = re.compile(r'".*"|=\S+', re.DOTALL)


def _translate(exc: psycopg.Error) -> HTTPException:
    status = next((code for error_type, code in _ERROR_STATUS.items() if isinstance(exc, error_type)), None)
    # `exc_info` verilmez: sürücünün DETAIL satırı bütün satır değerlerini yazar.
    logger.log(
        logging.ERROR if status is None else logging.WARNING,
        "database_error type=%s sqlstate=%s table=%s constraint=%s message=%s",
        type(exc).__name__,
        exc.sqlstate,
        exc.diag.table_name,
        exc.diag.constraint_name,
        _LOGGED_VALUES.sub("…", exc.diag.message_primary or str(exc)),
        stack_info=status is None,
    )
    if status is None:
        return HTTPException(status_code=500, detail="Veritabanı hatası.")
    return HTTPException(status_code=status, detail=_ERROR_DETAIL[status])


# ---------------------------------------------------------------------------
# Filtre sözlüğü
#
# Store metodları filtreleri `{"kolon": deger}` biçiminde verir; düz değer
# eşitlik demektir. Eşitlik dışındaki karşılaştırmalar aşağıdaki küçük tiplerle
# ifade edilir. Amaç, sorgu niyetini okunur tutmak ve SQL üretimini tek yerde
# toplamaktır.
# ---------------------------------------------------------------------------


class Condition:
    """Tek bir kolon karşılaştırması."""

    __slots__ = ()

    def build(self, column: sql.Identifier) -> tuple[sql.Composable, list[Any]]:
        raise NotImplementedError


class NotEq(Condition):
    __slots__ = ("value",)

    def __init__(self, value: Any) -> None:
        self.value = value

    def build(self, column: sql.Identifier) -> tuple[sql.Composable, list[Any]]:
        # NULL değerli satırlar `<>` ile elenmesin diye `is distinct from`.
        return sql.SQL("{} is distinct from %s").format(column), [self.value]


class Gte(Condition):
    __slots__ = ("value",)

    def __init__(self, value: Any) -> None:
        self.value = value

    def build(self, column: sql.Identifier) -> tuple[sql.Composable, list[Any]]:
        return sql.SQL("{} >= %s").format(column), [self.value]


class Gt(Condition):
    __slots__ = ("value",)

    def __init__(self, value: Any) -> None:
        self.value = value

    def build(self, column: sql.Identifier) -> tuple[sql.Composable, list[Any]]:
        return sql.SQL("{} > %s").format(column), [self.value]


class Lte(Condition):
    __slots__ = ("value",)

    def __init__(self, value: Any) -> None:
        self.value = value

    def build(self, column: sql.Identifier) -> tuple[sql.Composable, list[Any]]:
        return sql.SQL("{} <= %s").format(column), [self.value]


class In(Condition):
    __slots__ = ("values",)

    def __init__(self, values: Iterable[Any]) -> None:
        self.values = list(values)

    def build(self, column: sql.Identifier) -> tuple[sql.Composable, list[Any]]:
        if not self.values:
            # Boş küme: hiçbir satır eşleşmemeli. `in ()` geçersiz SQL olduğu için
            # sabit yanlış koşul üretilir.
            return sql.SQL("false"), []
        return sql.SQL("{} = any(%s)").format(column), [self.values]


class _IsNull(Condition):
    __slots__ = ()

    def build(self, column: sql.Identifier) -> tuple[sql.Composable, list[Any]]:
        return sql.SQL("{} is null").format(column), []


class _NotNull(Condition):
    __slots__ = ()

    def build(self, column: sql.Identifier) -> tuple[sql.Composable, list[Any]]:
        return sql.SQL("{} is not null").format(column), []


#: `{"left_at": IsNull}` biçiminde kullanılan tekil nesneler.
IsNull = _IsNull()
NotNull = _NotNull()


def build_where(filters: dict[str, Any] | None) -> tuple[sql.Composable, list[Any]]:
    """Filtre sözlüğünden `where` yan tümcesi üret.

    Filtre yoksa boş bir parça döner — çağıran `where` yazmaz. Bu, kazara
    tüm tabloyu etkileyen `update`/`delete` üretmeyi engellemek için
    çağıranın açıkça kontrol etmesi gereken bir durumdur.
    """
    if not filters:
        return sql.SQL(""), []

    parts: list[sql.Composable] = []
    params: list[Any] = []
    for column, value in filters.items():
        ident = sql.Identifier(column)
        if isinstance(value, Condition):
            fragment, extra = value.build(ident)
        elif value is None:
            fragment, extra = _IsNull().build(ident)
        else:
            fragment, extra = sql.SQL("{} = %s").format(ident), [value]
        parts.append(fragment)
        params.extend(extra)

    return sql.SQL(" where ") + sql.SQL(" and ").join(parts), params


def build_select_list(select: str) -> sql.Composable:
    """`"id,couple_id"` ya da `"*"` biçimindeki kolon listesini alıntıla."""
    columns = [c.strip() for c in select.split(",") if c.strip()]
    if not columns or columns == ["*"]:
        return sql.SQL("*")
    return sql.SQL(", ").join(sql.Identifier(c) for c in columns)


def build_order(order: str | None) -> sql.Composable:
    """`"created_at.desc"` / `"happened_at.desc,id.asc"` biçimini çevir."""
    if not order:
        return sql.SQL("")
    parts: list[sql.Composable] = []
    for chunk in order.split(","):
        chunk = chunk.strip()
        if not chunk:
            continue
        column, _, direction = chunk.partition(".")
        direction = direction.strip().lower()
        if direction not in ("", "asc", "desc"):
            raise ValueError(f"Gecersiz siralama yonu: {chunk!r}")
        keyword = sql.SQL(" desc") if direction == "desc" else sql.SQL(" asc")
        parts.append(sql.Identifier(column.strip()) + keyword)
    if not parts:
        return sql.SQL("")
    return sql.SQL(" order by ") + sql.SQL(", ").join(parts)


def _configure_connection(conn: psycopg.Connection) -> None:
    """Bağlantı başına tip dönüşümlerini uygula.

    `uuid` ve `numeric` kolonları Python tarafında düz `str` / `float` olarak
    okunur. Kimlikler uygulama boyunca metin olarak dolaşıyor (şema alanları,
    sözlük anahtarları, karşılaştırmalar); `UUID` nesnesi dönseydi her
    karşılaştırma sessizce yanlış sonuç verirdi. `numeric` için `Decimal` yerine
    `float`, enlem/boylam değerlerinin JSON'a sayı olarak çıkmasını sağlar.
    """
    conn.adapters.register_loader("uuid", psycopg.types.string.TextLoader)
    conn.adapters.register_loader("numeric", _FloatLoader)


class _FloatLoader(psycopg.adapt.Loader):
    def load(self, data) -> float | None:
        if data is None:
            return None
        return float(bytes(data))


class Database:
    """Uygulama ömrü boyunca yaşayan bağlantı havuzu."""

    def __init__(self, dsn: str, *, min_size: int = 1, max_size: int = 10, timeout: float = 15.0) -> None:
        self._transaction_connection: ContextVar[tuple[psycopg.Connection, tuple] | None] = ContextVar(
            "database_transaction_connection", default=None
        )
        self._pool = ConnectionPool(
            dsn,
            min_size=min_size,
            max_size=max_size,
            timeout=timeout,
            kwargs={"row_factory": dict_row, "autocommit": True},
            configure=_configure_connection,
            open=False,
        )
        self._pool.open()

    def close(self) -> None:
        self._pool.close()

    # -- temel çalıştırıcılar -------------------------------------------------

    @staticmethod
    def _execution_owner() -> tuple:
        # Contexts may be copied into another task/thread. A synchronous
        # transaction belongs only to the execution that opened it.
        try:
            task = asyncio.current_task()
        except RuntimeError:
            task = None
        return threading.get_ident(), task

    @contextmanager
    def _connection(self):
        binding = self._transaction_connection.get()
        if binding is not None and binding[1] == self._execution_owner():
            yield binding[0]
        else:
            with self._pool.connection() as conn:
                yield conn

    def fetch_all(self, query: sql.Composable, params: Sequence[Any] = ()) -> list[dict[str, Any]]:
        try:
            with self._connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(query, list(params))
                    return list(cur.fetchall())
        except psycopg.Error as exc:
            raise _translate(exc) from exc

    def fetch_one(self, query: sql.Composable, params: Sequence[Any] = ()) -> dict[str, Any] | None:
        rows = self.fetch_all(query, params)
        return rows[0] if rows else None

    def fetch_value(self, query: sql.Composable, params: Sequence[Any] = ()) -> Any:
        row = self.fetch_one(query, params)
        if row is None:
            return None
        return next(iter(row.values()))

    def execute(self, query: sql.Composable, params: Sequence[Any] = ()) -> int:
        """Satır döndürmeyen komut çalıştır; etkilenen satır sayısını döndür."""
        try:
            with self._connection() as conn:
                with conn.cursor() as cur:
                    cur.execute(query, list(params))
                    return cur.rowcount
        except psycopg.Error as exc:
            raise _translate(exc) from exc

    @contextmanager
    def transaction(self):
        """Bind helpers to one connection; nested scopes use savepoints."""
        try:
            with self._connection() as conn:
                with conn.transaction():
                    token = self._transaction_connection.set((conn, self._execution_owner()))
                    try:
                        yield conn
                    finally:
                        self._transaction_connection.reset(token)
        except psycopg.Error as exc:
            raise _translate(exc) from exc

    def healthy(self) -> bool:
        try:
            return self.fetch_value(sql.SQL("select 1")) == 1
        except psycopg.Error as exc:  # pragma: no cover - saglik kontrolu
            logger.warning("Veritabani saglik kontrolu basarisiz: %s", exc)
            return False
