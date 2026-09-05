"""Şema migration koşucusu.

`backend/db/migrations/*.sql` dosyalarını ada göre sıralı biçimde uygular ve
uyguladıklarını `public.schema_migrations` tablosunda tutar. Her dosya kendi
transaction'ında çalışır: yarım uygulanmış migration kalmaz.

Kullanım:
    python scripts/migrate.py            # bekleyenleri uygula
    python scripts/migrate.py --dry-run  # ne uygulanacağını göster, dokunma

Bağlantı `DATABASE_URL` ortam değişkeninden okunur.
"""

from __future__ import annotations

import argparse
import hashlib
import logging
import os
import sys
from pathlib import Path

import psycopg

logger = logging.getLogger("migrate")

MIGRATIONS_DIR = Path(__file__).resolve().parents[1] / "db" / "migrations"

# Aynı anda iki deploy migration koşarsa ikincisi bekler; kilit numarası bu
# uygulamaya özgü sabit bir değerdir.
_ADVISORY_LOCK_KEY = 8_140_233_517_001

_TRACKING_TABLE_DDL = """
create table if not exists public.schema_migrations (
    version     text primary key,
    checksum    text not null,
    applied_at  timestamptz not null default timezone('utc', now())
)
"""


class MigrationError(RuntimeError):
    pass


def _checksum(sql: str) -> str:
    return hashlib.sha256(sql.encode("utf-8")).hexdigest()


def discover_migrations() -> list[tuple[str, Path, str]]:
    """(version, path, sql) üçlülerini dosya adına göre sıralı döndür."""
    if not MIGRATIONS_DIR.is_dir():
        raise MigrationError(f"Migration dizini yok: {MIGRATIONS_DIR}")
    found = []
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        sql = path.read_text(encoding="utf-8")
        found.append((path.stem, path, sql))
    if not found:
        raise MigrationError(f"Migration dizini bos: {MIGRATIONS_DIR}")
    return found


def _applied_state(conn: psycopg.Connection) -> dict[str, str]:
    with conn.cursor() as cur:
        cur.execute(_TRACKING_TABLE_DDL)
        cur.execute("select version, checksum from public.schema_migrations")
        return {row[0]: row[1] for row in cur.fetchall()}


def run(database_url: str, *, dry_run: bool = False) -> int:
    migrations = discover_migrations()
    applied_count = 0

    with psycopg.connect(database_url, autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute("select pg_advisory_lock(%s)", (_ADVISORY_LOCK_KEY,))
        try:
            applied = _applied_state(conn)

            for version, path, sql in migrations:
                checksum = _checksum(sql)
                previous = applied.get(version)
                if previous is not None:
                    if previous != checksum:
                        raise MigrationError(
                            f"{version}: uygulanmis migration dosyasi degismis "
                            f"(kayitli {previous[:12]}, dosyada {checksum[:12]}). "
                            "Uygulanmis bir migration duzenlenmez; yeni bir dosya ekleyin."
                        )
                    logger.info("atlandi  %s (zaten uygulanmis)", version)
                    continue

                if dry_run:
                    logger.info("uygulanacak  %s", version)
                    applied_count += 1
                    continue

                logger.info("uygulaniyor  %s", version)
                with conn.transaction():
                    with conn.cursor() as cur:
                        cur.execute(sql)
                        cur.execute(
                            "insert into public.schema_migrations (version, checksum) values (%s, %s)",
                            (version, checksum),
                        )
                applied_count += 1
        finally:
            with conn.cursor() as cur:
                cur.execute("select pg_advisory_unlock(%s)", (_ADVISORY_LOCK_KEY,))

    return applied_count


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Sema migration'larini uygula.")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Uygulanacak migration'lari listele, veritabanina dokunma.",
    )
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

    database_url = os.getenv("DATABASE_URL", "").strip()
    if not database_url:
        logger.error("DATABASE_URL tanimli degil.")
        return 2

    try:
        count = run(database_url, dry_run=args.dry_run)
    except MigrationError as exc:
        logger.error("%s", exc)
        return 1
    except psycopg.Error as exc:
        logger.error("Veritabani hatasi: %s", exc)
        return 1

    verb = "uygulanacak" if args.dry_run else "uygulandi"
    logger.info("%d migration %s.", count, verb)
    return 0


if __name__ == "__main__":
    sys.exit(main())
