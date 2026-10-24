from __future__ import annotations

import asyncio
import contextvars
import os
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import HTTPException
from psycopg import sql

from app.services.db import Database

pytestmark = pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="TEST_DATABASE_URL tanımlı değil.")


@pytest.fixture
def db():
    instance = Database(os.environ["TEST_DATABASE_URL"], max_size=3)
    yield instance
    instance.close()


def test_queries_share_transaction_connection_and_nested_savepoint(db):
    with db.transaction() as outer:
        assert db.fetch_value(sql.SQL("select pg_backend_pid()")) == outer.info.backend_pid
        db.execute(sql.SQL("create temporary table transaction_probe (value int) on commit drop"))
        db.execute(sql.SQL("insert into transaction_probe values (1)"))
        with pytest.raises(RuntimeError, match="rollback savepoint"):
            with db.transaction() as inner:
                assert inner is outer
                db.execute(sql.SQL("insert into transaction_probe values (2)"))
                raise RuntimeError("rollback savepoint")
        assert db.fetch_value(sql.SQL("select sum(value) from transaction_probe")) == 1
    with db.transaction() as next_connection:
        assert db.fetch_value(sql.SQL("select pg_backend_pid()")) == next_connection.info.backend_pid


def test_failed_query_rolls_back_and_clears_binding(db):
    with pytest.raises(HTTPException):
        with db.transaction():
            db.execute(sql.SQL("select 1/0"))
    assert db.fetch_value(sql.SQL("select 42")) == 42
    with db.transaction():
        assert db.fetch_value(sql.SQL("select 43")) == 43


def test_copied_context_does_not_share_connection_with_another_thread(db):
    with db.transaction() as parent:
        copied = contextvars.copy_context()
        with ThreadPoolExecutor(max_workers=1) as executor:
            other_pid = executor.submit(copied.run, db.fetch_value, sql.SQL("select pg_backend_pid()")).result()
        assert other_pid != parent.info.backend_pid
        assert db.fetch_value(sql.SQL("select pg_backend_pid()")) == parent.info.backend_pid


def test_child_async_task_does_not_inherit_transaction_connection(db):
    async def scenario():
        with db.transaction() as parent:
            async def child():
                return db.fetch_value(sql.SQL("select pg_backend_pid()"))

            assert await asyncio.create_task(child()) != parent.info.backend_pid
            assert db.fetch_value(sql.SQL("select pg_backend_pid()")) == parent.info.backend_pid

    asyncio.run(scenario())


def test_failed_transaction_start_returns_connection_to_pool(db, monkeypatch):
    import psycopg

    original = psycopg.Connection.transaction

    def fail_start(self, *args, **kwargs):
        raise RuntimeError("injected transaction start")

    with monkeypatch.context() as patch:
        patch.setattr(psycopg.Connection, "transaction", fail_start)
        for _ in range(4):
            with pytest.raises(RuntimeError, match="injected transaction start"):
                with db.transaction():
                    pass
    assert psycopg.Connection.transaction is original
    assert db.fetch_value(sql.SQL("select 42")) == 42
