"""Read-only summary of the ssh-mcp audit log written by the ssh-mcp sidecar.

Each NanoClaw session can carry `opencode-xdg/ssh-mcp/audit.log` — one JSON object
per line describing a shell command an agent tried to run over ssh (decision
allow/deny, command class, exit code, duration). This reader exposes counts for
today plus the most recent command, with obvious credential patterns redacted.
"""

from __future__ import annotations

import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

DISCOVER_INTERVAL_S = 10.0
MAX_READ_BYTES = 4 * 1024 * 1024
COMMAND_MAX = 120
SECRET_RE = re.compile(
    r"(?i)\b(token|secret|password|passwd|api[_-]?key|authorization|bearer)\b"
    r"\s*[=:]?\s*(?:(?:bearer|basic|token)\s+)?\S+"
)


def redact_command(command: Any, limit: int = COMMAND_MAX) -> str:
    cleaned = SECRET_RE.sub(lambda match: f"{match.group(1)}=***", str(command or ""))
    cleaned = " ".join(cleaned.split())
    if len(cleaned) <= limit:
        return cleaned
    return cleaned[: limit - 1] + "…"


def _local_day_start_epoch() -> float:
    now = datetime.now().astimezone()
    return now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()


def _parse_ts(value: Any) -> Optional[float]:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _iso(epoch: Optional[float]) -> Optional[str]:
    if epoch is None:
        return None
    return datetime.fromtimestamp(epoch, tz=timezone.utc).isoformat().replace("+00:00", "Z")


class SshAuditReader:
    def __init__(self, sessions_root: Path) -> None:
        self.sessions_root = sessions_root
        self._paths: Dict[str, str] = {}
        self._last_discover = 0.0
        self._files: Dict[str, Dict[str, Any]] = {}
        self._summary_cache: Dict[str, Tuple[Any, Dict[str, Any]]] = {}

    def _discover(self) -> None:
        self._last_discover = time.monotonic()
        if not self.sessions_root.is_dir():
            return
        try:
            found = list(self.sessions_root.glob("*/*/opencode-xdg/ssh-mcp/audit.log"))
        except OSError:
            return
        for path in found:
            try:
                rel = path.relative_to(self.sessions_root)
            except ValueError:
                continue
            self._paths[str(path)] = rel.parts[0]

    def _entries(self, path: Path) -> List[dict]:
        try:
            stat = path.stat()
        except OSError:
            return []
        key = str(path)
        cached = self._files.get(key)
        if cached and cached["mtime"] == stat.st_mtime and cached["size"] == stat.st_size:
            return cached["entries"]
        try:
            with path.open("rb") as fh:
                if stat.st_size > MAX_READ_BYTES:
                    fh.seek(stat.st_size - MAX_READ_BYTES)
                    fh.readline()
                data = fh.read()
        except OSError:
            return []
        entries: List[dict] = []
        for raw in data.decode("utf-8", errors="replace").splitlines():
            if not raw.strip():
                continue
            try:
                parsed = json.loads(raw)
            except json.JSONDecodeError:
                continue
            if isinstance(parsed, dict):
                entries.append(parsed)
        self._files[key] = {"mtime": stat.st_mtime, "size": stat.st_size, "entries": entries}
        return entries

    def _agent_paths(self, agent_id: str) -> List[Path]:
        if time.monotonic() - self._last_discover >= DISCOVER_INTERVAL_S:
            self._discover()
        return [Path(path) for path, owner in self._paths.items() if owner == agent_id]

    def summary(self, agent_id: str) -> Dict[str, Any]:
        paths = self._agent_paths(agent_id)
        day_start = _local_day_start_epoch()
        stats: List[Tuple[str, float, int]] = []
        for path in paths:
            try:
                st = path.stat()
            except OSError:
                continue
            stats.append((str(path), st.st_mtime, st.st_size))
        cache_key = (round(day_start), tuple(stats))
        cached = self._summary_cache.get(agent_id)
        if cached and cached[0] == cache_key:
            return cached[1]

        allowed = denied = 0
        last_entry: Optional[dict] = None
        last_ts = 0.0
        for path in paths:
            for entry in self._entries(path):
                ts = _parse_ts(entry.get("timestamp"))
                if ts is not None and ts > last_ts:
                    last_ts = ts
                    last_entry = entry
                if ts is None or ts < day_start:
                    continue
                if str(entry.get("decision") or "").lower() == "deny":
                    denied += 1
                else:
                    allowed += 1
        result = {
            "allowed_today": allowed,
            "denied_today": denied,
            "last_command": redact_command(last_entry.get("command")) if last_entry else None,
            "last_command_at": _iso(last_ts) if last_entry else None,
            "last_binary": str(last_entry.get("binary")) if last_entry and last_entry.get("binary") else None,
            "last_decision": (
                str(last_entry.get("decision")) if last_entry and last_entry.get("decision") else None
            ),
        }
        self._summary_cache[agent_id] = (cache_key, result)
        return result
