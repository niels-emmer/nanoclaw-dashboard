"""Incremental tail of nanoclaw logs (ANSI stripped, rotation safe)."""

from __future__ import annotations

import re
from collections import deque
from pathlib import Path
from typing import Deque, List, Optional

ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
LEVEL_RE = re.compile(r"\b(ERROR|WARN|WARNING|INFO|DEBUG|TRACE)\b", re.IGNORECASE)
TIME_RE = re.compile(r"^\[(\d{2}:\d{2}:\d{2}(?:\.\d+)?)\]")


class LogTailer:
    def __init__(self, path: Path, max_lines: int = 300, read_cap: int = 256 * 1024) -> None:
        self.path = path
        self.max_lines = max_lines
        self.read_cap = read_cap
        self.lines: Deque[dict] = deque(maxlen=max_lines)
        self._offset = 0
        self._inode: Optional[int] = None
        self._backfill()

    def _backfill(self) -> None:
        try:
            stat = self.path.stat()
            with self.path.open("rb") as fh:
                start = max(0, stat.st_size - self.read_cap)
                fh.seek(start)
                chunk = fh.read()
            self._offset = stat.st_size
            self._inode = stat.st_ino
            text = chunk.decode("utf-8", errors="replace")
            if start > 0 and "\n" in text:
                text = text.split("\n", 1)[1]
            for line in text.splitlines():
                entry = parse_line(line)
                if entry:
                    self.lines.append(entry)
        except OSError:
            self._offset = 0
            self._inode = None

    def poll(self) -> None:
        try:
            stat = self.path.stat()
        except OSError:
            return
        if self._inode is not None and (stat.st_ino != self._inode or stat.st_size < self._offset):
            self.lines.clear()
            self._offset = 0
        try:
            with self.path.open("rb") as fh:
                fh.seek(self._offset)
                chunk = fh.read(512 * 1024)
            if not chunk:
                return
            self._offset += len(chunk)
            self._inode = stat.st_ino
            text = chunk.decode("utf-8", errors="replace")
            for line in text.splitlines():
                entry = parse_line(line)
                if entry:
                    self.lines.append(entry)
        except OSError:
            return

    def tail(self, limit: int = 200, level: Optional[str] = None) -> List[dict]:
        items = list(self.lines)
        if level:
            wanted = {part.strip().upper() for part in level.split(",") if part.strip()}
            items = [line for line in items if line["level"].upper() in wanted]
        return items[-limit:]

    def error_count(self) -> int:
        return sum(1 for line in self.lines if line["level"].upper() == "ERROR")

    def recent_error_count(self, window: int = 80) -> int:
        recent = list(self.lines)[-window:]
        return sum(1 for line in recent if line["level"].upper() == "ERROR")


def parse_line(raw: str) -> Optional[dict]:
    clean = ANSI_RE.sub("", raw).rstrip()
    if not clean.strip():
        return None
    text = clean[:4000]
    timestamp = None
    match = TIME_RE.match(clean)
    if match:
        timestamp = match.group(1)
    level_match = LEVEL_RE.search(clean)
    level = level_match.group(1).upper() if level_match else "INFO"
    if level == "WARNING":
        level = "WARN"
    return {"timestamp": timestamp, "level": level, "text": text}
