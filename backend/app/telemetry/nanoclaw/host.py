"""Host/instance metrics from /proc, the nanoclaw mount, and package.json."""

from __future__ import annotations

import json
import platform
import shutil
import socket
from pathlib import Path
from typing import Optional, Tuple

from ...util import safe_float


def read_version(root: Path) -> Optional[str]:
    try:
        data = json.loads((root / "package.json").read_text(encoding="utf-8"))
        version = data.get("version")
        return str(version) if version else None
    except (OSError, json.JSONDecodeError):
        return None


def _cpu_times() -> Optional[Tuple[int, int]]:
    try:
        line = Path("/proc/stat").read_text(encoding="utf-8").splitlines()[0]
        parts = [int(p) for p in line.split()[1:]]
        idle = parts[3] + (parts[4] if len(parts) > 4 else 0)
        return sum(parts), idle
    except (OSError, ValueError, IndexError):
        return None


def cpu_percent(prev: Optional[Tuple[int, int]], now: Optional[Tuple[int, int]]) -> Optional[float]:
    if not prev or not now:
        return None
    total_delta = now[0] - prev[0]
    idle_delta = now[1] - prev[1]
    if total_delta <= 0:
        return None
    return round(max(0.0, min(100.0, 100.0 * (1 - idle_delta / total_delta))), 1)


def memory_mb() -> Optional[Tuple[float, float]]:
    try:
        info = {}
        for line in Path("/proc/meminfo").read_text(encoding="utf-8").splitlines():
            key, _, rest = line.partition(":")
            info[key] = safe_float(rest.strip().split()[0])
        total = info.get("MemTotal", 0.0) / 1024
        available = info.get("MemAvailable", info.get("MemFree", 0.0)) / 1024
        if total <= 0:
            return None
        return round(total - available, 0), round(total, 0)
    except (OSError, ValueError, IndexError):
        return None


def disk_gb(path: Path) -> Optional[Tuple[float, float]]:
    try:
        usage = shutil.disk_usage(path)
        return round(usage.used / 1e9, 1), round(usage.total / 1e9, 1)
    except OSError:
        return None


def uptime_seconds() -> Optional[float]:
    try:
        return round(safe_float(Path("/proc/uptime").read_text().split()[0]), 0)
    except (OSError, ValueError, IndexError):
        return None


class HostMetrics:
    """Stateful sampler so CPU % is a delta between polls, not load average."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self._prev_cpu = _cpu_times()

    def sample(self) -> dict:
        now = _cpu_times()
        cpu = cpu_percent(self._prev_cpu, now)
        if now:
            self._prev_cpu = now
        mem = memory_mb()
        disk = disk_gb(self.root if self.root.exists() else Path("/"))
        return {
            "hostname": socket.gethostname(),
            "nanoclaw_version": read_version(self.root),
            "cpu_percent": cpu,
            "memory_used_mb": mem[0] if mem else None,
            "memory_total_mb": mem[1] if mem else None,
            "disk_used_gb": disk[0] if disk else None,
            "disk_total_gb": disk[1] if disk else None,
            "uptime_seconds": uptime_seconds(),
        }


def instance_info(root: Path) -> dict:
    return {
        "name": "NanoClaw",
        "version": read_version(root),
        "hostname": socket.gethostname(),
        "platform": platform.platform(),
    }
