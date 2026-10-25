from __future__ import annotations

import asyncio
import time
from types import SimpleNamespace

import httpx
from fastapi import FastAPI

from app.api.deps import get_current_user_id, get_data_store
from app.api.routes.memories import router


def test_slow_memory_database_work_does_not_block_health_on_the_same_event_loop():
    store_started = []

    def slow_list(*args, **kwargs):
        store_started.append(time.perf_counter())
        time.sleep(0.3)
        return []

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user_id] = lambda: "actor"
    app.dependency_overrides[get_data_store] = lambda: SimpleNamespace(list_memories=slow_list)

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    async def scenario():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as api:
            async def health_probe():
                while not store_started:
                    await asyncio.sleep(0)
                response = await api.get("/health")
                return response, time.perf_counter() - store_started[0]

            memory_response, (health_response, health_age) = await asyncio.gather(
                api.get("/memories"), health_probe()
            )
            assert memory_response.status_code == 200
            assert health_response.json() == {"status": "ok"}
            # This separates a blocked loop from worker I/O; it is not a latency SLA.
            assert health_age < 0.2

    asyncio.run(scenario())
