"""WebSocket fan-out hub: latest snapshot + bounded activity buffer."""

from __future__ import annotations

import asyncio
from collections import deque
from typing import Any, Optional

from fastapi import WebSocket

from .logging import get_logger


class EventHub:
    def __init__(self, max_clients: int = 50, buffer_size: int = 100) -> None:
        self._clients: set[WebSocket] = set()
        self._lock = asyncio.Lock()
        self._max = max_clients
        self._snapshot: Optional[Any] = None
        self._buffer: deque[Any] = deque(maxlen=buffer_size)
        self._snapshot_ready = asyncio.Event()
        self._log = get_logger(__name__)

    async def register(self, websocket: WebSocket) -> None:
        async with self._lock:
            await websocket.accept()
            if len(self._clients) >= self._max:
                self._log.warning("client_rejected_max_clients", max_clients=self._max)
                # Accept first so the 4003 close code is actually delivered.
                await websocket.close(code=4003)
                raise RuntimeError("too many clients connected")
            if self._snapshot is None:
                try:
                    await asyncio.wait_for(self._snapshot_ready.wait(), timeout=2.0)
                except asyncio.TimeoutError:
                    pass
            if self._snapshot is not None:
                try:
                    await websocket.send_json(self._snapshot)
                except Exception as exc:  # noqa: BLE001
                    self._log.warning("snapshot_flush_failed", error=str(exc))
            for payload in self._buffer:
                try:
                    await websocket.send_json(payload)
                except Exception as exc:  # noqa: BLE001
                    self._log.warning("history_flush_failed", error=str(exc))
                    break
            self._clients.add(websocket)
            self._log.info("client_connected", clients=len(self._clients))

    async def unregister(self, websocket: WebSocket) -> None:
        async with self._lock:
            if websocket in self._clients:
                self._clients.remove(websocket)
                self._log.info("client_disconnected", clients=len(self._clients))

    async def publish(self, payload: Any) -> None:
        kind = payload.get("type") if isinstance(payload, dict) else None
        if kind == "snapshot":
            self._snapshot = payload
            self._snapshot_ready.set()
        elif kind == "activity":
            self._buffer.append(payload)
        await self._broadcast(payload)

    async def _broadcast(self, payload: Any) -> None:
        dead: list[WebSocket] = []
        for ws in list(self._clients):
            try:
                await ws.send_json(payload)
            except Exception as exc:  # noqa: BLE001
                self._log.warning("client_send_failed", error=str(exc))
                dead.append(ws)
        for ws in dead:
            await self.unregister(ws)
