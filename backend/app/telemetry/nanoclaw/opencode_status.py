"""Read live agent turn state from OpenCode session databases.

NanoClaw's OpenCode provider does not write `container_state` in the session
DBs, but OpenCode itself records every part of the active turn in
`opencode.db` (sessions, messages, parts). The newest part shows whether a tool
is running (with tool name and start time) or whether the model is thinking /
responding. This reader is read-only and mtime-gated: inactive databases are
not re-queried, and only appended/changed DBs are polled.
"""

from __future__ import annotations

import json
import os
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from .ssh_audit import redact_command

DISCOVER_INTERVAL_S = 10.0
MAX_PART_AGE_MS = 6 * 60 * 60 * 1000
UNFINISHED_MAX_AGE_MS = 30 * 60 * 1000
MAX_SEEN_PARTS = 400

TOOL_LABELS = {
    "bash": "Bash",
    "read": "Read",
    "write": "Write",
    "edit": "Edit",
    "glob": "Glob",
    "grep": "Grep",
    "webfetch": "WebFetch",
    "websearch": "WebSearch",
    "task": "Task",
    "todowrite": "TodoWrite",
    "question": "Question",
    "apply_patch": "ApplyPatch",
    "patch": "Patch",
}


TOOL_DETAIL_KEYS = (
    "command",
    "filePath",
    "path",
    "pattern",
    "url",
    "query",
    "description",
    "prompt",
    "question",
    "title",
    "to",
    "name",
)
EXCERPT_MAX = 140
TOOL_DETAIL_MAX = 110
FALLBACK_VALUE_MAX = 80


def tool_display(name: Any) -> str:
    raw = str(name or "tool").strip()
    return TOOL_LABELS.get(raw.lower(), raw[:1].upper() + raw[1:] if raw else "Tool")


def _collapse(text: str) -> str:
    return " ".join(text.split())


def _tool_input_summary(state: Any) -> Optional[str]:
    """Short, credential-redacted summary of a tool call's input (command, path, query, …)."""
    if not isinstance(state, dict):
        return None
    raw = state.get("input")
    text: Optional[str] = None
    if isinstance(raw, str):
        text = raw
    elif isinstance(raw, dict):
        for key in TOOL_DETAIL_KEYS:
            value = raw.get(key)
            if isinstance(value, str) and value.strip():
                text = value
                break
        if text is None:
            # Last resort: a short single string value (never bulky file content).
            for value in raw.values():
                if isinstance(value, str) and value.strip() and len(value) <= FALLBACK_VALUE_MAX:
                    text = value
                    break
    if text is None:
        return None
    # Same credential redaction + whitespace collapsing as the tool-output endpoint.
    return redact_command(text)[:TOOL_DETAIL_MAX] or None


def _part_excerpt(part: Dict[str, Any]) -> Optional[str]:
    """Live 'what is the agent doing' snippet from one assistant part."""
    data = part.get("data")
    ptype = part.get("type")
    if ptype in ("text", "reasoning"):
        raw = data.get("text") if isinstance(data, dict) else None
        if isinstance(raw, str) and raw.strip():
            return _collapse(raw)[:EXCERPT_MAX]
        return None
    if ptype == "tool" and isinstance(data, dict):
        state = data.get("state") if isinstance(data.get("state"), dict) else {}
        detail = _tool_input_summary(state)
        if detail:
            return f"{tool_display(data.get('tool'))}: {detail}"[:EXCERPT_MAX]
    return None


def _iso(ms: Optional[int]) -> Optional[str]:
    if not ms:
        return None
    try:
        return (
            datetime.fromtimestamp(ms / 1000, tz=timezone.utc)
            .isoformat()
            .replace("+00:00", "Z")
        )
    except (OverflowError, OSError, ValueError):
        return None


def _idle_status() -> Dict[str, Any]:
    return {
        "phase": None,
        "tool": None,
        "tool_started_ms": None,
        "running_tool": False,
        "updated_ms": 0,
        "session_id": None,
        "task_title": None,
        "excerpt": None,
        "compacting": False,
    }


class OpenCodeStatusReader:
    def __init__(self, sessions_root: Path) -> None:
        self.sessions_root = sessions_root
        self._dbs: Dict[str, Dict[str, Any]] = {}
        self._last_discover = 0.0
        # Initialize existing DBs silently (no activity event flood on startup).
        self.poll(now_ms=int(time.time() * 1000), emit=False)

    def _discover(self) -> None:
        self._last_discover = time.monotonic()
        if not self.sessions_root.is_dir():
            return
        try:
            paths = list(self.sessions_root.glob("*/*/opencode-xdg/opencode/opencode.db"))
        except OSError:
            return
        for path in paths:
            key = str(path)
            if key in self._dbs:
                continue
            try:
                rel = path.relative_to(self.sessions_root)
                agent_id = rel.parts[0]
            except ValueError:
                continue
            self._dbs[key] = {
                "agent_id": agent_id,
                "mtime": 0.0,
                "initialized": False,
                "seen": {},
                "status": _idle_status(),
            }

    @staticmethod
    def _pick_mtime(path: Path) -> float:
        best = 0.0
        for candidate in (path, Path(str(path) + "-wal")):
            try:
                best = max(best, candidate.stat().st_mtime)
            except OSError:
                pass
        return best

    @staticmethod
    def _open(path: Path) -> Optional[sqlite3.Connection]:
        try:
            conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=0.5)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA query_only=ON")
            return conn
        except sqlite3.DatabaseError:
            return None

    def poll(self, now_ms: Optional[int] = None, emit: bool = True) -> List[Dict[str, Any]]:
        """Refresh changed OpenCode DBs and return new tool activity events."""
        now_ms = now_ms if now_ms is not None else int(time.time() * 1000)
        if time.monotonic() - self._last_discover >= DISCOVER_INTERVAL_S:
            self._discover()
        events: List[Dict[str, Any]] = []
        for key, state in list(self._dbs.items()):
            path = Path(key)
            mtime = self._pick_mtime(path)
            if not state["initialized"]:
                self._refresh(path, state, now_ms, events, emit=False)
                state["initialized"] = True
                state["mtime"] = mtime
            elif mtime > state["mtime"]:
                self._refresh(path, state, now_ms, events, emit=emit)
                state["mtime"] = mtime
        return events

    def status(self, agent_id: str) -> Dict[str, Any]:
        """Merged live status for an agent across all of its OpenCode DBs."""
        entries = [state["status"] for state in self._dbs.values() if state["agent_id"] == agent_id]
        if not entries:
            return _idle_status()
        running = [entry for entry in entries if entry.get("running_tool")]
        if running:
            return max(running, key=lambda e: (e.get("tool_started_ms") or 0, e.get("updated_ms") or 0))
        active = [entry for entry in entries if entry.get("phase")]
        if active:
            return max(active, key=lambda e: e.get("updated_ms") or 0)
        return max(entries, key=lambda e: e.get("updated_ms") or 0)

    def _refresh(
        self,
        path: Path,
        state: Dict[str, Any],
        now_ms: int,
        events: List[Dict[str, Any]],
        emit: bool,
    ) -> None:
        conn = self._open(path)
        if conn is None:
            return
        try:
            session_row = conn.execute(
                "SELECT id, title, time_updated FROM session ORDER BY time_updated DESC LIMIT 1"
            ).fetchone()
            if session_row is None:
                state["status"] = _idle_status()
                return
            session_id = session_row["id"]
            session_title = (session_row["title"] or "").strip() or None
            try:
                session_updated = int(session_row["time_updated"] or 0)
            except (TypeError, ValueError):
                session_updated = 0
            msg_row = conn.execute(
                "SELECT id, time_created, data FROM message WHERE session_id = ? "
                "ORDER BY time_created DESC, id DESC LIMIT 1",
                (session_id,),
            ).fetchone()
            latest_message_id = msg_row["id"] if msg_row is not None else None
            msg_data: Dict[str, Any] = {}
            if msg_row is not None:
                try:
                    parsed_msg = json.loads(msg_row["data"])
                    msg_data = parsed_msg if isinstance(parsed_msg, dict) else {}
                except (json.JSONDecodeError, TypeError):
                    msg_data = {}
            msg_role = msg_data.get("role")
            msg_created = int(msg_row["time_created"] or 0) if msg_row is not None else 0
            cutoff_ms = now_ms - MAX_PART_AGE_MS
            try:
                part_rows = conn.execute(
                    "SELECT p.id, p.message_id, p.time_created, p.time_updated, p.data, "
                    "m.data AS message_data FROM part p LEFT JOIN message m ON m.id = p.message_id "
                    "WHERE p.session_id = ? AND p.time_created >= ? "
                    "ORDER BY p.time_created DESC, p.id DESC LIMIT 40",
                    (session_id, cutoff_ms),
                ).fetchall()
                roles_available = True
            except sqlite3.OperationalError:
                # Older opencode.db without message.data: fall back to the
                # part-only query and only trust parts of the newest message.
                roles_available = False
                part_rows = conn.execute(
                    "SELECT id, message_id, time_created, time_updated, data FROM part "
                    "WHERE session_id = ? AND time_created >= ? "
                    "ORDER BY time_created DESC, id DESC LIMIT 40",
                    (session_id, cutoff_ms),
                ).fetchall()
            parts: List[Dict[str, Any]] = []
            for row in part_rows:
                try:
                    data = json.loads(row["data"])
                except (json.JSONDecodeError, TypeError):
                    continue
                if not isinstance(data, dict):
                    continue
                part_message_id = row["message_id"]
                if roles_available:
                    try:
                        message_data = json.loads(row["message_data"]) if row["message_data"] else {}
                    except (json.JSONDecodeError, TypeError):
                        message_data = {}
                    assistant = isinstance(message_data, dict) and message_data.get("role") == "assistant"
                else:
                    assistant = part_message_id == latest_message_id and msg_role == "assistant"
                parts.append(
                    {
                        "id": row["id"],
                        "message_id": part_message_id,
                        "created_ms": int(row["time_created"] or 0),
                        "updated_ms": int(row["time_updated"] or 0),
                        "type": data.get("type"),
                        "data": data,
                        "assistant": assistant,
                    }
                )
            newest_part = max(
                parts, key=lambda p: (p["created_ms"], p["updated_ms"], p["id"]), default=None
            )

            # A tool part can only be running if it belongs to the session's
            # newest message. A killed/interrupted turn can leave an orphaned
            # `running` part behind; newer messages prove the agent moved on.
            running_tool: Optional[Dict[str, Any]] = None
            seen: Dict[str, str] = state["seen"]
            agent_id = state["agent_id"]
            for part in parts:
                if part["type"] != "tool":
                    continue
                pdata = part["data"]
                tool_state = pdata.get("state") if isinstance(pdata.get("state"), dict) else {}
                status = str(tool_state.get("status") or "completed").lower()
                tool = tool_display(pdata.get("tool"))
                time_info = tool_state.get("time") if isinstance(tool_state.get("time"), dict) else {}
                start_ms = int(time_info.get("start") or part["created_ms"] or 0)
                end_ms = time_info.get("end")
                duration_ms = None
                if isinstance(end_ms, (int, float)) and start_ms:
                    duration_ms = max(0, int(end_ms) - start_ms)
                entry = {
                    "id": part["id"],
                    "tool": tool,
                    "status": status,
                    "start_ms": start_ms,
                    "duration_ms": duration_ms,
                }
                if (
                    status == "running"
                    and part["message_id"] == latest_message_id
                    and (running_tool is None or start_ms > running_tool["start_ms"])
                ):
                    running_tool = entry

                if not emit:
                    seen[entry["id"]] = status
                    continue
                previous = seen.get(entry["id"])
                if previous is None:
                    if status == "running":
                        events.append(self._event(agent_id, "tool", f"Running {tool}", "running", tool, start_ms, None, entry["id"]))
                    elif status == "error":
                        events.append(self._event(agent_id, "error", f"{tool} failed", "failed", tool, start_ms, duration_ms, entry["id"]))
                    else:
                        events.append(self._event(agent_id, "tool", f"{tool} completed", "completed", tool, start_ms, duration_ms, entry["id"]))
                    seen[entry["id"]] = status
                elif previous == "running" and status != "running":
                    if status == "error":
                        events.append(self._event(agent_id, "error", f"{tool} failed", "failed", tool, start_ms, duration_ms, entry["id"]))
                    else:
                        events.append(self._event(agent_id, "tool", f"{tool} completed", "completed", tool, start_ms, duration_ms, entry["id"]))
                    seen[entry["id"]] = status

            while len(seen) > MAX_SEEN_PARTS:
                seen.pop(next(iter(seen)))

            excerpt: Optional[str] = None
            compacting = False
            for part in parts:
                if part["message_id"] != latest_message_id:
                    continue
                if part["type"] == "compaction":
                    compacting = True
            # Live "what is it doing" excerpt: the newest assistant content part —
            # running tool input, assistant text or reasoning (user prompts are
            # never used). Parts of the newest message win; recent older
            # assistant parts are a fallback when that message has no content yet.
            ordered_parts = sorted(
                (part for part in parts if part["assistant"]),
                key=lambda p: (p["created_ms"], p["updated_ms"], p["id"]),
                reverse=True,
            )
            for group in (
                [part for part in ordered_parts if part["message_id"] == latest_message_id],
                [part for part in ordered_parts if part["message_id"] != latest_message_id],
            ):
                for part in group:
                    excerpt = _part_excerpt(part)
                    if excerpt:
                        break
                if excerpt:
                    break

            status_payload: Dict[str, Any] = {
                "phase": None,
                "tool": None,
                "tool_started_ms": None,
                "running_tool": False,
                "updated_ms": session_updated,
                "session_id": session_id,
                "task_title": session_title,
                "excerpt": excerpt,
                "compacting": compacting,
            }
            if running_tool is not None:
                status_payload.update(
                    {
                        "phase": "tool",
                        "tool": running_tool["tool"],
                        "tool_started_ms": running_tool["start_ms"],
                        "running_tool": True,
                    }
                )
                if newest_part is not None:
                    status_payload["updated_ms"] = max(session_updated, newest_part["updated_ms"])
            else:
                unfinished = False
                if msg_row is not None:
                    msg_time = msg_data.get("time") if isinstance(msg_data.get("time"), dict) else {}
                    if msg_role == "assistant" and not msg_time.get("completed"):
                        unfinished = True
                if unfinished:
                    newest_type = newest_part["type"] if newest_part else None
                    newest_updated = newest_part["updated_ms"] if newest_part else msg_created
                    effective_updated = max(session_updated, msg_created, newest_updated)
                    if now_ms - effective_updated <= UNFINISHED_MAX_AGE_MS:
                        status_payload["phase"] = "responding" if newest_type == "text" else "thinking"
                        status_payload["updated_ms"] = effective_updated
            state["status"] = status_payload
        except sqlite3.DatabaseError:
            return
        finally:
            conn.close()

    @staticmethod
    def _event(
        agent_id: str,
        kind: str,
        summary: str,
        status: str,
        tool: str,
        start_ms: int,
        duration_ms: Optional[int],
        part_id: str,
    ) -> Dict[str, Any]:
        return {
            "agent_id": agent_id,
            "timestamp": _iso(start_ms) or _iso(int(time.time() * 1000)),
            "kind": kind,
            "summary": summary,
            "status": status,
            "tool": tool,
            "duration_ms": duration_ms,
            "part_id": part_id,
        }
