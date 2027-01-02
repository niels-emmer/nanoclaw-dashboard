"""Read-only instance-hygiene readers: breaker, upgrade state, versions, backups, error log."""

from __future__ import annotations

import json
import re
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

ERROR_RE = re.compile(r"\bERROR\b", re.IGNORECASE)
ERROR_LOG_TAIL = 256 * 1024


class HygieneReader:
    def __init__(self, root: Path) -> None:
        self.root = root
        self._cache: Dict[str, Tuple[Any, Any]] = {}

    def _json(self, path: Path) -> Optional[dict]:
        try:
            mtime = path.stat().st_mtime
        except OSError:
            return None
        key = str(path)
        cached = self._cache.get(key)
        if cached and cached[0] == mtime:
            return cached[1]
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            data = None
        self._cache[key] = (mtime, data)
        return data if isinstance(data, dict) else None

    def container_config(self, folder: str) -> Optional[dict]:
        """On-disk `groups/<folder>/container.json` for config-drift comparison."""
        if not folder:
            return None
        return self._json(self.root / "groups" / folder / "container.json")

    def _schema_version(self) -> Optional[int]:
        path = self.root / "data" / "v2.db"
        try:
            mtime = path.stat().st_mtime
        except OSError:
            return None
        key = "schema_version"
        cached = self._cache.get(key)
        if cached and cached[0] == mtime:
            return cached[1]
        value: Optional[int] = None
        try:
            conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=1.0)
            try:
                conn.execute("PRAGMA query_only=ON")
                row = conn.execute("SELECT MAX(version) FROM schema_version").fetchone()
                value = int(row[0]) if row and row[0] is not None else None
            finally:
                conn.close()
        except sqlite3.DatabaseError:
            value = None
        self._cache[key] = (mtime, value)
        return value

    def _newest_backup(self) -> Optional[float]:
        base = self.root / "data" / "backups"
        if not base.is_dir():
            return None
        newest: Optional[float] = None
        try:
            entries = list(base.iterdir())
        except OSError:
            return None
        for entry in entries:
            if not entry.name.startswith("nanoclaw-backup-"):
                continue
            try:
                mtime = entry.stat().st_mtime
            except OSError:
                continue
            if newest is None or mtime > newest:
                newest = mtime
        return newest

    def _error_log(self) -> Tuple[int, int]:
        path = self.root / "logs" / "nanoclaw.error.log"
        try:
            st = path.stat()
        except OSError:
            return 0, 0
        key = "error_log"
        stamp = (st.st_size, st.st_mtime)
        cached = self._cache.get(key)
        if cached and cached[0] == stamp:
            return cached[1]
        recent = 0
        try:
            with path.open("rb") as fh:
                if st.st_size > ERROR_LOG_TAIL:
                    fh.seek(st.st_size - ERROR_LOG_TAIL)
                    fh.readline()
                chunk = fh.read()
            for line in chunk.decode("utf-8", errors="replace").splitlines():
                if ERROR_RE.search(line):
                    recent += 1
        except OSError:
            pass
        result = (st.st_size, recent)
        self._cache[key] = (stamp, result)
        return result

    def sample(self) -> Dict[str, Any]:
        breaker = self._json(self.root / "data" / "circuit-breaker.json") or {}
        upgrade = self._json(self.root / "data" / "upgrade-state.json") or {}
        versions = self._json(self.root / "versions.json") or {}
        backup_ts = self._newest_backup()
        error_bytes, error_recent = self._error_log()
        now = time.time()
        attempt = breaker.get("attempt")
        return {
            "breaker_at": breaker.get("timestamp"),
            "breaker_attempt": int(attempt) if isinstance(attempt, (int, float)) and attempt else None,
            "upgrade_version": upgrade.get("version"),
            "upgrade_at": upgrade.get("updatedAt"),
            "onecli_versions": {str(k): str(v) for k, v in versions.items()},
            "schema_version": self._schema_version(),
            "backup_at": (
                datetime.fromtimestamp(backup_ts, tz=timezone.utc).isoformat().replace("+00:00", "Z")
                if backup_ts
                else None
            ),
            "backup_age_days": round((now - backup_ts) / 86400.0, 1) if backup_ts else None,
            "error_log_bytes": error_bytes,
            "error_log_recent": error_recent,
        }
