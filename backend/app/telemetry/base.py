"""Telemetry source interface shared by the live, mock and unavailable sources."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import AsyncIterator, Dict, List, Optional

from ..models import SCHEMA_VERSION


class TelemetrySource(ABC):
    mode: str = "mock"

    @abstractmethod
    async def stream(self) -> AsyncIterator[dict]:
        """Yield WS frames (snapshot / activity)."""

    @abstractmethod
    def snapshot(self) -> dict:
        """Return the current DashboardSnapshot dict."""

    @abstractmethod
    def logs(self, limit: int = 200, level: Optional[str] = None) -> List[dict]:
        ...

    @abstractmethod
    def agent_messages(self, agent_id: str, limit: int = 50) -> Optional[List[dict]]:
        """Recent conversation rows for one agent, or None when the agent is unknown."""

    @abstractmethod
    def agent_logs(self, agent_id: str, limit: int = 200) -> Optional[List[dict]]:
        """Recent per-agent container log lines, or None when the agent is unknown."""

    @abstractmethod
    def agent_tool_output(self, agent_id: str) -> Optional[dict]:
        """Latest tool output for one agent, or None when unavailable."""

    @abstractmethod
    def config_groups(self) -> List[dict]:
        ...

    @abstractmethod
    def config_file(self, path: str) -> Optional[dict]:
        ...


class UnavailableSource(TelemetrySource):
    """Live mode is enabled but the nanoclaw source cannot be read."""

    mode = "unavailable"

    def __init__(self, detail: str) -> None:
        self.detail = detail
        self._snapshot = {
            "schema_version": SCHEMA_VERSION,
            "generated_at": _now(),
            "source": {"mode": "unavailable", "ok": False, "detail": detail},
            "instance": {
                "name": "NanoClaw",
                "version": None,
                "hostname": None,
                "platform": None,
                "upgrade_version": None,
                "upgrade_at": None,
                "schema_version": None,
                "onecli_versions": {},
            },
            "agents": [],
            "topology": {"channels": [], "edges": []},
            "usage": {
                "tokens_today": {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0, "total": 0},
                "cost_today_usd": 0.0,
                "cost_complete": True,
                "peak_context_percent": None,
                "unknown_models": [],
                "pricing_note": "",
                "by_model": [],
            },
            "system": {
                "hostname": None,
                "nanoclaw_version": None,
                "cpu_percent": None,
                "memory_used_mb": None,
                "memory_total_mb": None,
                "disk_used_gb": None,
                "disk_total_gb": None,
                "active_sessions": 0,
                "total_sessions": 0,
                "uptime_seconds": None,
                "circuit_breaker_at": None,
                "breaker_attempt": None,
                "backup_at": None,
                "backup_age_days": None,
                "error_log_bytes": 0,
                "error_log_recent": 0,
            },
            "alerts": [
                {
                    "id": "source-unavailable",
                    "kind": "source",
                    "severity": "error",
                    "title": "Live source unavailable",
                    "detail": detail,
                }
            ],
            "pending": [],
            "delivery": {
                "delivered_today": 0,
                "failed_today": 0,
                "success_percent": None,
                "avg_latency_ms": None,
                "turns_today": 0,
                "turn_p50_ms": None,
                "turn_p95_ms": None,
                "scheduled_pending": 0,
                "recurring_tasks": 0,
                "next_wake_at": None,
            },
            "exposure": {
                "unregistered_total": 0,
                "unregistered_recent_24h": 0,
                "unregistered_messages": 0,
                "unregistered": [],
                "open_channels": [],
                "owners": 0,
                "admins": 0,
                "users": 0,
                "dm_mappings": 0,
                "memberships": 0,
            },
        }

    def snapshot(self) -> dict:
        self._snapshot["generated_at"] = _now()
        return dict(self._snapshot)

    async def stream(self) -> AsyncIterator[dict]:
        import asyncio

        while True:
            yield {"type": "snapshot", "schema_version": SCHEMA_VERSION, "data": self.snapshot()}
            await asyncio.sleep(2)

    def logs(self, limit: int = 200, level: Optional[str] = None) -> List[dict]:
        return []

    def agent_messages(self, agent_id: str, limit: int = 50) -> Optional[List[dict]]:
        return None

    def agent_logs(self, agent_id: str, limit: int = 200) -> Optional[List[dict]]:
        return None

    def agent_tool_output(self, agent_id: str) -> Optional[dict]:
        return None

    def config_groups(self) -> List[dict]:
        return []

    def config_file(self, path: str) -> Optional[dict]:
        return None


def _now() -> str:
    from ..util import utc_now_iso

    return utc_now_iso()
