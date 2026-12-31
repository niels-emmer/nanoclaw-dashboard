"""FastAPI application: read-only snapshot/activity stream + on-demand GETs."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager, suppress
from typing import AsyncIterator, Optional

from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect

from .config import settings
from .events import EventHub
from .logging import get_logger
from .models import SCHEMA_VERSION
from .security import is_allowed_origin
from .telemetry.base import TelemetrySource, UnavailableSource
from .telemetry.mock import MockSource
from .telemetry.nanoclaw.source import NanoclawSource

log = get_logger(__name__)


def build_source() -> TelemetrySource:
    """Pick the live source when enabled; never fall back to mock silently."""
    if settings.enabled:
        try:
            log.info("nanoclaw_source_enabled", root=str(settings.root_path))
            return NanoclawSource(settings)
        except Exception as exc:  # noqa: BLE001
            log.error("nanoclaw_source_unavailable", error=str(exc))
            return UnavailableSource(str(exc))
    log.info("mock_source_active", profile=settings.mock_profile)
    return MockSource(settings)


telemetry_source: TelemetrySource = build_source()
event_hub = EventHub(max_clients=settings.max_clients, buffer_size=settings.event_buffer_size)
_telemetry_task: Optional[asyncio.Task] = None


async def _run_telemetry_loop(source: TelemetrySource) -> None:
    try:
        async for frame in source.stream():
            await event_hub.publish(frame)
    except asyncio.CancelledError:
        raise
    except Exception as exc:  # noqa: BLE001
        log.error("telemetry_loop_failed", error=str(exc))


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    global _telemetry_task
    log.info("starting_telemetry_loop", mode=telemetry_source.mode)
    _telemetry_task = asyncio.create_task(_run_telemetry_loop(telemetry_source))
    try:
        yield
    finally:
        if _telemetry_task:
            _telemetry_task.cancel()
            with suppress(asyncio.CancelledError):
                await _telemetry_task
        log.info("telemetry_loop_stopped")


app = FastAPI(title=settings.app_name, lifespan=lifespan)


def _require_origin(request: Request) -> None:
    if not is_allowed_origin(request.headers.get("origin"), request.headers.get("host")):
        raise HTTPException(status_code=403, detail="origin not allowed")


@app.get("/health")
async def health() -> dict:
    source = telemetry_source
    ok = source.mode != "unavailable"
    return {
        "status": "ok" if ok else "degraded",
        "source": source.mode,
        "schema_version": SCHEMA_VERSION,
    }


@app.get("/api/state")
async def state(request: Request) -> dict:
    _require_origin(request)
    return telemetry_source.snapshot()


@app.get("/api/config/tree")
async def config_tree(request: Request) -> dict:
    _require_origin(request)
    return {"groups": telemetry_source.config_groups()}


@app.get("/api/config/file")
async def config_file(path: str, request: Request) -> dict:
    _require_origin(request)
    content = telemetry_source.config_file(path)
    if content is None:
        raise HTTPException(status_code=404, detail="not found")
    return content


@app.get("/api/logs")
async def logs(
    request: Request,
    limit: int = Query(default=200, ge=1, le=500),
    level: Optional[str] = Query(default=None),
) -> dict:
    _require_origin(request)
    return {"lines": telemetry_source.logs(limit=limit, level=level)}


@app.get("/api/agents/{agent_id}/messages")
async def agent_messages(
    agent_id: str,
    request: Request,
    limit: int = Query(default=50, ge=1, le=200),
) -> dict:
    _require_origin(request)
    messages = telemetry_source.agent_messages(agent_id, limit=limit)
    if messages is None:
        raise HTTPException(status_code=404, detail="unknown agent")
    return {"agent_id": agent_id, "messages": messages}


@app.websocket("/ws/events")
async def events_socket(websocket: WebSocket) -> None:
    origin = websocket.headers.get("origin")
    host_header = websocket.headers.get("host")
    if not is_allowed_origin(origin, host_header):
        log.warning("websocket_origin_rejected", origin=origin)
        await websocket.accept()
        await websocket.close(code=4003)
        return
    try:
        await event_hub.register(websocket)
    except RuntimeError:
        return
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        await event_hub.unregister(websocket)


_default_openapi = app.openapi


def _openapi_with_websocket() -> dict:
    """Add the WebSocket endpoint (omitted by FastAPI) to the OpenAPI schema."""
    if app.openapi_schema:
        return app.openapi_schema
    schema = _default_openapi()
    schema.setdefault("paths", {})["/ws/events"] = {
        "get": {
            "summary": "WebSocket dashboard stream",
            "description": (
                "On connect sends the latest `snapshot` frame, then buffered "
                "`activity` frames, then live frames. Rejected connections "
                "are accepted then closed with code 4003."
            ),
            "responses": {"101": {"description": "Switching Protocols (WebSocket upgrade)"}},
            "x-websocket": True,
        }
    }
    return schema


app.openapi = _openapi_with_websocket
