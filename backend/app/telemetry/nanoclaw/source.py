"""Live read-only telemetry source for a nanoclaw install.

All data comes from SQLite in read-only mode, session JSONL files and the log
file. Nothing here writes to the nanoclaw tree. Schema problems degrade the
source explicitly instead of falling back to mock data.
"""

from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import time
from datetime import datetime, timezone
from collections import OrderedDict
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple
from uuid import uuid4

from ...config import Settings
from ...logging import get_logger
from ...models import SCHEMA_VERSION, ActivityEvent, activity_frame, snapshot_frame
from ...pricing import Pricing
from ...util import empty_tokens, extract_text, normalize_timestamp, safe_float, summarize, utc_now_iso
from ..base import TelemetrySource
from .central import CentralReader, SchemaError
from .config_files import collect_config_groups, read_config_file
from .host import HostMetrics, instance_info
from .hygiene import HygieneReader
from .logs import LogTailer, parse_line
from .opencode_status import OpenCodeStatusReader
from .ssh_audit import SshAuditReader, redact_command
from .usage import UsageTracker

log = get_logger(__name__)

CHANNEL_LABELS = {
    "whatsapp": "WhatsApp",
    "matrix": "Matrix",
    "mobile": "Mobile",
    "telegram": "Telegram",
    "discord": "Discord",
    "slack": "Slack",
    "signal": "Signal",
    "cli": "CLI",
    "tasker": "Tasker",
    "imessage": "iMessage",
    "email": "Email",
    "sms": "SMS",
    "agent": "Agent bus",
}
STALE_HEARTBEAT_MS = 120_000
ACTIVE_HEARTBEAT_MS = 15_000
OPENCODE_FRESH_MS = 15_000
CLAIM_ACTIVE_MS = 120_000
CLAIM_GRACE_MS = 60_000
ERROR_STATE_TTL_S = 120
HISTORY_LIMIT = 30
REQUEST_MAX = 140


def channel_label(channel_type: Optional[str]) -> str:
    key = (channel_type or "user").lower()
    return CHANNEL_LABELS.get(key, key.replace("_", " ").title())


def _now_epoch() -> float:
    return time.time()


def _iso_to_epoch(value: Optional[str]) -> Optional[float]:
    if not value:
        return None
    try:
        from datetime import datetime

        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _pending_options(raw: Any) -> List[str]:
    """Parse a pending_* options_json blob into human-readable option labels."""
    if not raw:
        return []
    try:
        parsed = json.loads(raw) if isinstance(raw, str) else raw
    except (json.JSONDecodeError, TypeError):
        return []
    if not isinstance(parsed, list):
        return []
    out: List[str] = []
    for entry in parsed:
        if isinstance(entry, dict):
            label = entry.get("label") or entry.get("value") or entry.get("selectedLabel")
            if label:
                out.append(str(label))
        elif isinstance(entry, str) and entry:
            out.append(entry)
    return out


def _sqlite_utc_epoch(value: Optional[str]) -> Optional[float]:
    """Parse a SQLite timestamp stored as UTC-without-zone (nanoclaw convention)."""
    if not value:
        return None
    try:
        from datetime import datetime, timezone

        parsed = datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.timestamp()
    except ValueError:
        return None


class SessionWatcher:
    """Tails one session's inbound/outbound SQLite databases."""

    def __init__(self, session_id: str, agent_group_id: str, path: Path) -> None:
        self.session_id = session_id
        self.agent_group_id = agent_group_id
        self.path = path
        self.inbound_path = path / "inbound.db"
        self.outbound_path = path / "outbound.db"
        self.heartbeat_path = path / ".heartbeat"
        self._in_mtime = 0.0
        self._out_mtime = 0.0
        self._last_in_seq = 0
        self._last_out_seq = 0
        self._container_state: Optional[dict] = None
        self._acks: Dict[str, str] = {}
        self._processing_claims: Dict[str, str] = {}
        self._failed: set[str] = set()
        self._primed = False
        self._metrics: Optional[dict] = None
        self._metrics_day = ""
        self._attachments: Dict[str, int] = {}
        self._latest_inbound_row: Optional[dict] = None
        self._latest_inbound_mtime = -1.0
        self._latest_inbound_loaded = False

    def _conn(self, db: Path) -> sqlite3.Connection:
        conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=2.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA query_only=ON")
        return conn

    def _stat_mtime(self, path: Path) -> float:
        try:
            return path.stat().st_mtime
        except OSError:
            return 0.0

    def prime(self) -> None:
        if self._primed:
            return
        self._primed = True
        if self.inbound_path.is_file():
            try:
                conn = self._conn(self.inbound_path)
                try:
                    row = conn.execute("SELECT COALESCE(MAX(seq), 0) AS m FROM messages_in").fetchone()
                    self._last_in_seq = int(row["m"] or 0)
                    for r in conn.execute(
                        "SELECT message_out_id, status FROM delivered WHERE status = 'failed'"
                    ):
                        self._failed.add(r["message_out_id"])
                finally:
                    conn.close()
                self._in_mtime = self._stat_mtime(self.inbound_path)
            except sqlite3.DatabaseError:
                pass
        if self.outbound_path.is_file():
            try:
                conn = self._conn(self.outbound_path)
                try:
                    row = conn.execute("SELECT COALESCE(MAX(seq), 0) AS m FROM messages_out").fetchone()
                    self._last_out_seq = int(row["m"] or 0)
                    cs = conn.execute("SELECT * FROM container_state WHERE id = 1").fetchone()
                    self._container_state = dict(cs) if cs else None
                    for r in conn.execute(
                        "SELECT message_id, status, status_changed FROM processing_ack"
                    ):
                        self._acks[r["message_id"]] = r["status"]
                        if r["status"] == "processing":
                            self._processing_claims[r["message_id"]] = r["status_changed"] or ""
                finally:
                    conn.close()
                self._out_mtime = self._stat_mtime(self.outbound_path)
            except sqlite3.DatabaseError:
                pass

    def _compute_metrics(self) -> dict:
        day = datetime.now().astimezone().strftime("%Y-%m-%d")
        now_iso = utc_now_iso()
        result: Dict[str, Any] = {
            "scheduled_pending": 0,
            "next_wake_at": None,
            "recurring_tasks": 0,
            "retries": 0,
            "delivered_today": 0,
            "failed_today": 0,
            "delivery_latency_sum": 0.0,
            "delivery_latency_n": 0,
            "turn_latencies": [],
        }

        def _epoch(iso: Optional[str]) -> Optional[float]:
            """Parse nanoclaw timestamps: naive SQL values are UTC (not host-local)."""
            if not iso:
                return None
            try:
                parsed = datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
            except ValueError:
                return None
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            return parsed.timestamp()

        delivered_rows: List[tuple] = []
        inbound_today: Dict[str, Optional[str]] = {}
        if self.inbound_path.is_file():
            try:
                conn = self._conn(self.inbound_path)
                try:
                    row = conn.execute(
                        "SELECT COUNT(*) AS n FROM messages_in WHERE process_after IS NOT NULL AND process_after > ?",
                        (now_iso,),
                    ).fetchone()
                    result["scheduled_pending"] = int(row["n"] or 0)
                    row = conn.execute(
                        "SELECT MIN(process_after) AS m FROM messages_in WHERE process_after IS NOT NULL AND process_after > ?",
                        (now_iso,),
                    ).fetchone()
                    if row and row["m"]:
                        result["next_wake_at"] = normalize_timestamp(row["m"])
                    row = conn.execute(
                        "SELECT COUNT(*) AS n FROM messages_in WHERE recurrence IS NOT NULL"
                    ).fetchone()
                    result["recurring_tasks"] = int(row["n"] or 0)
                    row = conn.execute("SELECT COUNT(*) AS n FROM messages_in WHERE tries > 0").fetchone()
                    result["retries"] = int(row["n"] or 0)
                    for r in conn.execute(
                        "SELECT message_out_id, delivered_at, status FROM delivered WHERE delivered_at >= ?",
                        (day,),
                    ):
                        delivered_rows.append(
                            (
                                str(r["message_out_id"] or ""),
                                str(r["delivered_at"] or ""),
                                str(r["status"] or ""),
                            )
                        )
                    inbound_today = {
                        str(r["id"]): str(r["timestamp"] or "")
                        for r in conn.execute(
                            "SELECT id, timestamp FROM messages_in WHERE timestamp >= ?", (day,)
                        )
                    }
                finally:
                    conn.close()
            except sqlite3.DatabaseError:
                inbound_today = {}

        outbound_today: Dict[str, Optional[str]] = {}
        ack_rows: List[sqlite3.Row] = []
        if self.outbound_path.is_file():
            try:
                conn = self._conn(self.outbound_path)
                try:
                    for r in conn.execute(
                        "SELECT id, timestamp FROM messages_out WHERE timestamp >= ?", (day,)
                    ):
                        outbound_today[str(r["id"])] = str(r["timestamp"] or "")
                    ack_rows = conn.execute(
                        "SELECT message_id, status_changed FROM processing_ack WHERE status_changed >= ?",
                        (day,),
                    ).fetchall()
                finally:
                    conn.close()
            except sqlite3.DatabaseError:
                ack_rows = []

        for mid, delivered_at, status in delivered_rows:
            if status == "failed":
                result["failed_today"] += 1
            else:
                result["delivered_today"] += 1
            if status == "failed":
                continue
            d = _epoch(delivered_at)
            o = _epoch(outbound_today.get(mid))
            if d is not None and o is not None and d >= o:
                result["delivery_latency_sum"] += (d - o) * 1000.0
                result["delivery_latency_n"] += 1

        turn_latencies: List[float] = []
        for r in ack_rows:
            mid = str(r["message_id"])
            i = _epoch(inbound_today.get(mid))
            a = _epoch(r["status_changed"])
            if a is not None and i is not None and a >= i:
                turn_latencies.append((a - i) * 1000.0)
        result["turn_latencies"] = turn_latencies
        return result

    def metrics(self) -> dict:
        day = datetime.now().astimezone().strftime("%Y-%m-%d")
        if self._metrics is None or self._metrics_day != day:
            self._metrics = self._compute_metrics()
            self._metrics_day = day
        return self._metrics

    def attachment_count(self, direction: str, message_id: Optional[str]) -> int:
        """Files attached to a message row, looked up in the session inbox/outbox dir."""
        if not message_id:
            return 0
        key = f"{direction}:{message_id}"
        if key in self._attachments:
            return self._attachments[key]
        subdir = "inbox" if direction == "in" else "outbox"
        base = self.path / subdir / str(message_id)
        count = 0
        if base.is_dir():
            try:
                count = sum(1 for p in base.iterdir() if p.is_file())
            except OSError:
                count = 0
        self._attachments[key] = count
        return count

    def poll(self) -> dict:
        if not self._primed:
            self.prime()
        result: Dict[str, Any] = {
            "inbound": [],
            "outbound": [],
            "tool": None,
            "failed": [],
            "acks_failed": [],
        }
        in_mtime = self._stat_mtime(self.inbound_path)
        if in_mtime and in_mtime != self._in_mtime:
            self._in_mtime = in_mtime
            self._metrics = None
            try:
                conn = self._conn(self.inbound_path)
                try:
                    rows = conn.execute(
                        "SELECT id, seq, timestamp, channel_type, content, source_session_id, tries, status "
                        "FROM messages_in WHERE seq > ? ORDER BY seq LIMIT 50",
                        (self._last_in_seq,),
                    ).fetchall()
                    for row in rows:
                        self._last_in_seq = max(self._last_in_seq, int(row["seq"] or 0))
                        result["inbound"].append(dict(row))
                    failed_rows = conn.execute(
                        "SELECT message_out_id, status, delivered_at FROM delivered WHERE status = 'failed'"
                    ).fetchall()
                    for row in failed_rows:
                        key = row["message_out_id"]
                        if key not in self._failed:
                            self._failed.add(key)
                            result["failed"].append(dict(row))
                finally:
                    conn.close()
            except sqlite3.DatabaseError as exc:
                log.warning("session_inbound_read_failed", session=self.session_id, error=str(exc))

        out_mtime = self._stat_mtime(self.outbound_path)
        if out_mtime and out_mtime != self._out_mtime:
            self._out_mtime = out_mtime
            self._metrics = None
            try:
                conn = self._conn(self.outbound_path)
                try:
                    rows = conn.execute(
                        "SELECT id, seq, timestamp, channel_type, content, in_reply_to "
                        "FROM messages_out WHERE seq > ? ORDER BY seq LIMIT 50",
                        (self._last_out_seq,),
                    ).fetchall()
                    for row in rows:
                        self._last_out_seq = max(self._last_out_seq, int(row["seq"] or 0))
                        result["outbound"].append(dict(row))
                    cs = conn.execute("SELECT * FROM container_state WHERE id = 1").fetchone()
                    state = dict(cs) if cs else None
                    if state != self._container_state:
                        self._container_state = state
                        result["tool"] = state
                    current_claims: Dict[str, str] = {}
                    for row in conn.execute("SELECT message_id, status, status_changed FROM processing_ack"):
                        mid = row["message_id"]
                        if row["status"] == "processing":
                            current_claims[mid] = row["status_changed"] or ""
                        if self._acks.get(mid) != row["status"]:
                            self._acks[mid] = row["status"]
                            if row["status"] == "failed":
                                result["acks_failed"].append(dict(row))
                    self._processing_claims = current_claims
                finally:
                    conn.close()
            except sqlite3.DatabaseError as exc:
                log.warning("session_outbound_read_failed", session=self.session_id, error=str(exc))
        return result

    def heartbeat_age_ms(self) -> Optional[int]:
        try:
            mtime = self.heartbeat_path.stat().st_mtime
        except OSError:
            return None
        return max(0, int((time.time() - mtime) * 1000))

    def processing_claim_age_ms(self, now_ms: int) -> Optional[int]:
        ages: List[int] = []
        for raw in self._processing_claims.values():
            ts = _sqlite_utc_epoch(raw)
            if ts is not None:
                ages.append(max(0, int(now_ms - ts * 1000)))
        return min(ages) if ages else None

    def latest_inbound(self) -> Optional[dict]:
        """Newest wake-triggering inbound row, mtime-cached.

        Falls back to the newest row on older schemas without `trigger`.
        """
        if not self.inbound_path.is_file():
            return None
        mtime = self._stat_mtime(self.inbound_path)
        if self._latest_inbound_loaded and mtime == self._latest_inbound_mtime:
            return self._latest_inbound_row
        row: Optional[dict] = None
        try:
            conn = self._conn(self.inbound_path)
            try:
                try:
                    found = conn.execute(
                        "SELECT id, seq, timestamp, kind, channel_type, content, source_session_id "
                        "FROM messages_in WHERE trigger = 1 ORDER BY seq DESC LIMIT 1"
                    ).fetchone()
                except sqlite3.OperationalError:
                    found = conn.execute(
                        "SELECT id, seq, timestamp, kind, channel_type, content, source_session_id "
                        "FROM messages_in ORDER BY seq DESC LIMIT 1"
                    ).fetchone()
                row = dict(found) if found is not None else None
            finally:
                conn.close()
        except sqlite3.DatabaseError:
            row = None
        self._latest_inbound_row = row
        self._latest_inbound_mtime = mtime
        self._latest_inbound_loaded = True
        return row

    def recent_rows(self, limit: int = 4) -> Tuple[List[dict], List[dict]]:
        inbound: List[dict] = []
        outbound: List[dict] = []
        if self.inbound_path.is_file():
            try:
                conn = self._conn(self.inbound_path)
                try:
                    rows = conn.execute(
                        "SELECT id, seq, timestamp, channel_type, content, source_session_id "
                        "FROM messages_in ORDER BY seq DESC LIMIT ?",
                        (limit,),
                    ).fetchall()
                    inbound = [dict(r) for r in rows]
                finally:
                    conn.close()
            except sqlite3.DatabaseError:
                pass
        if self.outbound_path.is_file():
            try:
                conn = self._conn(self.outbound_path)
                try:
                    rows = conn.execute(
                        "SELECT id, seq, timestamp, channel_type, platform_id, content, in_reply_to "
                        "FROM messages_out ORDER BY seq DESC LIMIT ?",
                        (limit,),
                    ).fetchall()
                    outbound = [dict(r) for r in rows]
                finally:
                    conn.close()
            except sqlite3.DatabaseError:
                pass
        return inbound, outbound


class NanoclawSource(TelemetrySource):
    mode = "live"

    def __init__(self, settings: Settings) -> None:
        self.root = settings.root_path
        data_dir = self.root / "data"
        self.sessions_root = data_dir / "v2-sessions"
        central_path = data_dir / "v2.db"
        try:
            self.central = CentralReader(central_path)
        except SchemaError:
            raise
        self.pricing = Pricing(settings.pricing_file)
        self.usage = UsageTracker(self.root, self.pricing)
        self.opencode = OpenCodeStatusReader(self.sessions_root)
        self.ssh_audit = SshAuditReader(self.sessions_root)
        self.logs_tailer = LogTailer(settings.logs_path)
        self.host = HostMetrics(self.root)
        self.hygiene = HygieneReader(self.root)
        self.backup_stale_days = settings.backup_stale_days
        self.poll_interval_s = settings.poll_interval_ms / 1000.0
        self._central: Dict[str, Any] = self.central.refresh()
        self._groups: Dict[str, dict] = {}
        self._configs: Dict[str, dict] = {}
        self._labels: Dict[str, str] = {}
        self._sessions: List[dict] = []
        self._watchers: Dict[str, SessionWatcher] = {}
        self._agent_last_session: Dict[str, str] = {}
        self._agent_runtime: Dict[str, dict] = {}
        self._inbound_cache: "OrderedDict[str, dict]" = OrderedDict()
        self._memory_cache: Dict[str, tuple] = {}
        self._tool_runtime: Dict[str, dict] = {}
        self._seen_pending: set[str] = set()
        self._pending_history: List[ActivityEvent] = []
        self._apply_central(seed=True)

    # ------------------------------------------------------------- central state

    def _label(self, agent_id: str) -> str:
        if agent_id in self._labels:
            return self._labels[agent_id]
        group = self._groups.get(agent_id)
        if group:
            return str(group.get("name") or agent_id)
        return agent_id

    @staticmethod
    def _agent_node(agent_id: Optional[str]) -> Optional[str]:
        return f"agent:{agent_id}" if agent_id else None

    @staticmethod
    def _channel_node(channel_type: Optional[str]) -> Optional[str]:
        return f"channel:{channel_type}" if channel_type else None

    def _apply_central(self, seed: bool = False) -> None:
        data = self.central.refresh()
        self._central = data
        self._groups = {g["id"]: g for g in data["groups"]}
        self._configs = data["configs"]
        labels = {}
        for gid, group in self._groups.items():
            cfg = self._configs.get(gid) or {}
            assistant_name = (cfg.get("assistant_name") or "").strip()
            name = (group.get("name") or "").strip()
            labels[gid] = assistant_name or name or gid
        self._labels = labels
        self._sessions = data["sessions"]

        # Sessions -> watchers (only session folders that exist on disk)
        new_watchers: Dict[str, SessionWatcher] = {}
        for row in self._sessions:
            sid = row["id"]
            gid = row["agent_group_id"]
            path = self.sessions_root / gid / sid
            if not path.is_dir():
                continue
            watcher = self._watchers.get(sid)
            if watcher is None:
                watcher = SessionWatcher(sid, gid, path)
                watcher.prime()
                state = watcher._container_state
                if seed and state and state.get("current_tool"):
                    self._tool_runtime[gid] = {
                        "tool": state.get("current_tool"),
                        "started_at": state.get("tool_started_at"),
                        "declared_timeout_ms": state.get("tool_declared_timeout_ms"),
                        "updated_at": state.get("updated_at"),
                    }
            new_watchers[sid] = watcher
        self._watchers = new_watchers

        for row in self._sessions:
            gid = row["agent_group_id"]
            sid = row["id"]
            if sid not in self._watchers:
                continue
            current_sid = self._agent_last_session.get(gid)
            current_row = next((r for r in self._sessions if r["id"] == current_sid), None)
            if current_row is None or _session_rank(row) >= _session_rank(current_row):
                self._agent_last_session[gid] = sid

        # pending-decision bookkeeping: seed so the first snapshot does not
        # flood the activity feed with everything already waiting.
        if seed:
            self._seen_pending = {item["id"] for item in self._build_pending()}

    def _primary_agent_ids(self) -> set[str]:
        primary = set()
        mg_by_id = self._central["messaging_groups"]
        for wiring in self._central["wirings"]:
            if wiring["messaging_group_id"] in mg_by_id and wiring["agent_group_id"] in self._groups:
                primary.add(wiring["agent_group_id"])
        return primary

    # ------------------------------------------------------------------ polling

    def _collect_events(self, tick: dict) -> List[ActivityEvent]:
        events: List[ActivityEvent] = []
        for sid, data in tick.items():
            watcher = self._watchers.get(sid)
            if watcher is None:
                continue
            gid = watcher.agent_group_id
            label = self._label(gid)
            for row in data["inbound"]:
                ev = self._inbound_event(watcher, row)
                if ev:
                    events.append(ev)
            for row in data["outbound"]:
                ev = self._outbound_event(watcher, row)
                if ev:
                    events.append(ev)
            if data.get("tool"):
                ev = self._tool_event(watcher, data["tool"])
                if ev:
                    events.append(ev)
            for row in data.get("failed", []):
                events.append(
                    ActivityEvent(
                        id=str(uuid4()),
                        timestamp=normalize_timestamp(row.get("delivered_at")) or utc_now_iso(),
                        kind="error",
                        source=label,
                        target="delivery",
                        summary="Message delivery failed",
                        status="failed",
                        agent_id=gid,
                        source_node=self._agent_node(gid),
                        target_node="delivery",
                    )
                )
                self._mark_error(gid)
            for row in data.get("acks_failed", []):
                events.append(
                    ActivityEvent(
                        id=str(uuid4()),
                        timestamp=normalize_timestamp(row.get("status_changed")) or utc_now_iso(),
                        kind="error",
                        source=label,
                        target="processing",
                        summary=f"Processing failed for message {str(row.get('message_id'))[:8]}",
                        status="failed",
                        agent_id=gid,
                        source_node=self._agent_node(gid),
                        target_node="processing",
                    )
                )
                self._mark_error(gid)
        return events

    def _inbound_event(self, watcher: SessionWatcher, row: dict) -> Optional[ActivityEvent]:
        gid = watcher.agent_group_id
        content = row.get("content")
        if not content:
            return None
        source_label = "User"
        source_node: Optional[str] = None
        source_session = row.get("source_session_id")
        if source_session:
            src = next((s for s in self._sessions if s["id"] == source_session), None)
            source_agent_id = src["agent_group_id"] if src else None
            source_label = self._label(source_agent_id) if source_agent_id else "Agent"
            source_node = self._agent_node(source_agent_id)
        elif row.get("channel_type"):
            source_label = channel_label(row.get("channel_type"))
            source_node = self._channel_node(row.get("channel_type"))
        self._remember_inbound(
            row.get("id"),
            {
                "agent_group_id": gid,
                "channel_type": row.get("channel_type"),
                "source_session_id": source_session,
            },
        )
        self._bump_activity(gid, row.get("timestamp"))
        return ActivityEvent(
            id=str(uuid4()),
            timestamp=normalize_timestamp(row.get("timestamp")) or utc_now_iso(),
            kind="message",
            source=source_label,
            target=self._label(gid),
            source_node=source_node,
            target_node=self._agent_node(gid),
            summary=summarize(content),
            direction="in",
            agent_id=gid,
            attachments=watcher.attachment_count("in", row.get("id")),
        )

    def _outbound_event(self, watcher: SessionWatcher, row: dict) -> Optional[ActivityEvent]:
        gid = watcher.agent_group_id
        content = row.get("content")
        if not content:
            return None
        target_label, target_node = self._outbound_target(row, None)
        self._bump_activity(gid, row.get("timestamp"))
        return ActivityEvent(
            id=str(uuid4()),
            timestamp=normalize_timestamp(row.get("timestamp")) or utc_now_iso(),
            kind="response",
            source=self._label(gid),
            target=target_label,
            source_node=self._agent_node(gid),
            target_node=target_node,
            summary=summarize(content),
            direction="out",
            status="completed",
            agent_id=gid,
            attachments=watcher.attachment_count("out", row.get("id")),
        )

    def _outbound_target(self, row: dict, cached: Optional[dict]) -> tuple[str, Optional[str]]:
        """Resolve the display label and node id for an outbound message."""
        channel_type = row.get("channel_type")
        if channel_type == "agent":
            target_gid = row.get("platform_id")
            if target_gid and target_gid in self._groups:
                return self._label(target_gid), self._agent_node(target_gid)
            reply = cached or self._inbound_cache.get(row.get("in_reply_to") or "")
            if reply and reply.get("source_session_id"):
                src = next((s for s in self._sessions if s["id"] == reply["source_session_id"]), None)
                if src:
                    return self._label(src["agent_group_id"]), self._agent_node(src["agent_group_id"])
            return "Agent", None
        if channel_type:
            return channel_label(channel_type), self._channel_node(channel_type)
        reply = cached or self._inbound_cache.get(row.get("in_reply_to") or "")
        if reply:
            if reply.get("source_session_id"):
                src = next((s for s in self._sessions if s["id"] == reply["source_session_id"]), None)
                if src:
                    return self._label(src["agent_group_id"]), self._agent_node(src["agent_group_id"])
            if reply.get("channel_type"):
                return channel_label(reply["channel_type"]), self._channel_node(reply["channel_type"])
        return "User", None

    def _tool_event(self, watcher: SessionWatcher, state: Optional[dict]) -> Optional[ActivityEvent]:
        gid = watcher.agent_group_id
        prev = self._tool_runtime.get(gid) or {}
        tool = state.get("current_tool") if state else None
        prev_tool = prev.get("tool")
        if not tool and not prev_tool:
            return None
        if tool == prev_tool:
            return None
        now = utc_now_iso()
        self._tool_runtime[gid] = {
            "tool": tool,
            "started_at": state.get("tool_started_at") if state else None,
            "declared_timeout_ms": state.get("tool_declared_timeout_ms") if state else None,
            "updated_at": state.get("updated_at") if state else None,
        }
        if tool:
            self._bump_activity(gid, None)
            return ActivityEvent(
                id=str(uuid4()),
                timestamp=normalize_timestamp(state.get("tool_started_at") if state else None) or now,
                kind="tool",
                source=self._label(gid),
                target="tool",
                summary=f"Running {tool}",
                status="running",
                agent_id=gid,
                source_node=self._agent_node(gid),
                target_node="tool",
                tool=str(tool),
            )
        return ActivityEvent(
            id=str(uuid4()),
            timestamp=now,
            kind="tool",
            source=self._label(gid),
            target="tool",
            summary=f"{prev_tool} finished",
            status="completed",
            agent_id=gid,
            source_node=self._agent_node(gid),
            target_node="tool",
            tool=str(prev_tool),
        )

    def _remember_inbound(self, message_id: Optional[str], info: dict) -> None:
        if not message_id:
            return
        self._inbound_cache[message_id] = info
        self._inbound_cache.move_to_end(message_id)
        while len(self._inbound_cache) > 800:
            self._inbound_cache.popitem(last=False)

    def _runtime(self, agent_id: str) -> dict:
        return self._agent_runtime.setdefault(
            agent_id, {"activity_count": 0, "last_active": None, "last_error_ts": 0.0}
        )

    def _bump_activity(self, agent_id: str, timestamp: Optional[str]) -> None:
        rt = self._runtime(agent_id)
        rt["activity_count"] += 1
        rt["last_active"] = normalize_timestamp(timestamp) or utc_now_iso()

    def _mark_error(self, agent_id: str) -> None:
        self._runtime(agent_id)["last_error_ts"] = _now_epoch()

    # ------------------------------------------------------------------ history

    def _seed_history(self) -> List[ActivityEvent]:
        events: List[ActivityEvent] = []
        for sid, watcher in self._watchers.items():
            gid = watcher.agent_group_id
            inbound, outbound = watcher.recent_rows(limit=3)
            for row in inbound:
                content = row.get("content")
                if not content:
                    continue
                source_label = channel_label(row.get("channel_type")) if row.get("channel_type") else "User"
                source_node = self._channel_node(row.get("channel_type"))
                if row.get("source_session_id"):
                    src = next((s for s in self._sessions if s["id"] == row["source_session_id"]), None)
                    source_label = self._label(src["agent_group_id"]) if src else "Agent"
                    source_node = self._agent_node(src["agent_group_id"]) if src else None
                events.append(
                    ActivityEvent(
                        id=str(uuid4()),
                        timestamp=normalize_timestamp(row.get("timestamp")) or utc_now_iso(),
                        kind="message",
                        source=source_label,
                        target=self._label(gid),
                        source_node=source_node,
                        target_node=self._agent_node(gid),
                        summary=summarize(content),
                        direction="in",
                        agent_id=gid,
                    )
                )
            for row in outbound:
                content = row.get("content")
                if not content:
                    continue
                target_label, target_node = self._outbound_target(row, None)
                events.append(
                    ActivityEvent(
                        id=str(uuid4()),
                        timestamp=normalize_timestamp(row.get("timestamp")) or utc_now_iso(),
                        kind="response",
                        source=self._label(gid),
                        target=target_label,
                        source_node=self._agent_node(gid),
                        target_node=target_node,
                        summary=summarize(content),
                        direction="out",
                        agent_id=gid,
                    )
                )
        events.sort(key=lambda e: e.timestamp, reverse=True)
        return events[:HISTORY_LIMIT]

    # ---------------------------------------------------------------- snapshots

    def _session_row(self, agent_id: str) -> Optional[dict]:
        sid = self._agent_last_session.get(agent_id)
        if not sid:
            return None
        return next((s for s in self._sessions if s["id"] == sid), None)

    @staticmethod
    def _task_request_for_agent(watchers: List[SessionWatcher]) -> Optional[str]:
        latest_row: Optional[dict] = None
        latest_ts = ""
        for watcher in watchers:
            row = watcher.latest_inbound()
            if not row:
                continue
            ts = normalize_timestamp(row.get("timestamp")) or ""
            if latest_row is None or ts >= latest_ts:
                latest_row = row
                latest_ts = ts
        if latest_row is None:
            return None
        content = extract_text(latest_row.get("content"))
        if not content:
            return None
        text = redact_command(content, limit=REQUEST_MAX)
        return text or None

    def _build_agent(self, group: dict, primary: set[str], now: float) -> dict:
        gid = group["id"]
        cfg = self._configs.get(gid) or {}
        usage = self.usage.agent_usage(gid)
        rt = self._runtime(gid)
        session = self._session_row(gid)
        container_status = session.get("container_status") if session else None
        watcher = self._watchers.get(session["id"]) if session else None
        heartbeat = watcher.heartbeat_age_ms() if watcher else None

        # Aggregate live signals across every session of this agent.
        now_ms = int(now * 1000)
        agent_watchers = [w for w in self._watchers.values() if w.agent_group_id == gid]
        hb_ages = [age for age in (w.heartbeat_age_ms() for w in agent_watchers) if age is not None]
        hb_min = min(hb_ages) if hb_ages else None
        claim_ages = [
            age
            for age in (w.processing_claim_age_ms(now_ms) for w in agent_watchers)
            if age is not None
        ]
        claim_min = min(claim_ages) if claim_ages else None
        oc = self.opencode.status(gid)
        oc_updated = int(oc.get("updated_ms") or 0)
        oc_started = int(oc.get("tool_started_ms") or 0)
        oc_running = bool(oc.get("running_tool")) and (
            oc_started == 0 or now_ms - oc_started <= 30 * 60 * 1000
        )
        oc_phase = oc.get("phase")
        hb_fresh = hb_min is not None and hb_min <= ACTIVE_HEARTBEAT_MS
        oc_recent = oc_updated > 0 and (now_ms - oc_updated) <= OPENCODE_FRESH_MS
        claim_active = claim_min is not None and claim_min <= CLAIM_ACTIVE_MS and (
            hb_fresh or claim_min <= CLAIM_GRACE_MS or oc_running
        )

        audit = self.ssh_audit.summary(gid)
        drift = self._config_drift(group, cfg)
        memory = self._memory_stats(group.get("folder") or "")
        sched_pending = recurring = retries = 0
        next_wake: Optional[str] = None
        for watcher in agent_watchers:
            mw = watcher.metrics()
            sched_pending += int(mw.get("scheduled_pending") or 0)
            recurring += int(mw.get("recurring_tasks") or 0)
            retries += int(mw.get("retries") or 0)
            nw = mw.get("next_wake_at")
            if nw and (next_wake is None or str(nw) < str(next_wake)):
                next_wake = str(nw)
        tool_state = self._tool_runtime.get(gid) or {}
        runtime_tool = tool_state.get("tool")
        started_epoch = _iso_to_epoch(tool_state.get("started_at")) or _iso_to_epoch(
            tool_state.get("updated_at")
        )
        tool_elapsed = None
        if runtime_tool and started_epoch:
            elapsed = max(0, int((now - started_epoch) * 1000))
            declared = int(tool_state.get("declared_timeout_ms") or 0)
            if elapsed <= max(declared * 2 if declared else 0, 30 * 60 * 1000):
                tool_elapsed = elapsed

        active = hb_fresh or oc_recent or oc_running or claim_active or (runtime_tool is not None and tool_elapsed is not None)
        phase: Optional[str] = None
        current_tool: Optional[str] = None
        if active:
            if oc_running and oc.get("tool"):
                phase = "tool"
                current_tool = str(oc["tool"])
                started_ms = int(oc.get("tool_started_ms") or 0)
                tool_elapsed = max(0, now_ms - started_ms) if started_ms else None
            elif runtime_tool is not None and tool_elapsed is not None:
                phase = "tool"
                current_tool = str(runtime_tool)
            elif oc_phase in ("thinking", "responding") and (oc_recent or hb_fresh or claim_active):
                phase = oc_phase
            else:
                phase = "thinking"

        liveness = "unknown"
        if hb_min is not None and hb_min <= STALE_HEARTBEAT_MS:
            liveness = "alive"

        state = "idle"
        if active:
            state = "running"
        elif container_status in ("starting", "spinning_up"):
            state = "spinning_up"
        if now - float(rt.get("last_error_ts") or 0) < ERROR_STATE_TTL_S:
            state = "error"

        return {
            "id": gid,
            "label": self._label(gid),
            "folder": group.get("folder"),
            "provider": cfg.get("provider") or group.get("agent_provider"),
            "model": usage.get("model") or cfg.get("model"),
            "state": state,
            "active": active,
            "phase": phase,
            "liveness": liveness,
            "container_status": container_status,
            "heartbeat_age_ms": hb_min if hb_min is not None else heartbeat,
            "current_tool": current_tool if phase == "tool" else None,
            "tool_elapsed_ms": tool_elapsed if phase == "tool" else None,
            "context_tokens": usage.get("context_tokens"),
            "context_limit": usage.get("context_limit", 200_000),
            "context_percent": usage.get("context_percent"),
            "tokens_today": usage.get("tokens_today") or empty_tokens(),
            "cost_today_usd": usage.get("cost_today_usd"),
            "activity_count": int(rt.get("activity_count") or 0),
            "last_active": normalize_timestamp(session.get("last_active")) if session else rt.get("last_active"),
            "session_id": session.get("id") if session else None,
            "skills": cfg.get("skills") or [],
            "primary": gid in primary,
            "effort": cfg.get("effort"),
            "mcp_servers": cfg.get("mcp_servers") or [],
            "mounts": cfg.get("mounts") or [],
            "remote_commands_today": int(audit.get("allowed_today") or 0) + int(audit.get("denied_today") or 0),
            "remote_denied_today": int(audit.get("denied_today") or 0),
            "last_remote_command": audit.get("last_command"),
            "last_remote_command_at": audit.get("last_command_at"),
            "task_title": oc.get("task_title"),
            "task_request": self._task_request_for_agent(agent_watchers),
            "task_excerpt": oc.get("excerpt"),
            "compacting": bool(oc.get("compacting")),
            "memory_files": memory["files"],
            "memory_updated_at": memory["updated_at"],
            "scheduled_pending": sched_pending,
            "next_wake_at": next_wake,
            "recurring_tasks": recurring,
            "retries": retries,
            "config_drift": drift,
        }

    def _build_topology(self, agents: List[dict], primary: set[str]) -> dict:
        group_ids = {a["id"] for a in agents}
        mg_by_id = self._central["messaging_groups"]
        agents_by_channel: Dict[str, set[str]] = {}
        wired_agents: Dict[str, set[str]] = {}
        for wiring in self._central["wirings"]:
            mg = mg_by_id.get(wiring["messaging_group_id"])
            gid = wiring["agent_group_id"]
            if not mg or gid not in group_ids:
                continue
            ctype = mg.get("channel_type") or "unknown"
            agents_by_channel.setdefault(ctype, set()).add(gid)
            wired_agents.setdefault(ctype, set())
        counts: Dict[str, int] = {}
        channel_meta: Dict[str, dict] = {}
        for mg in mg_by_id.values():
            ctype = mg.get("channel_type") or "unknown"
            counts[ctype] = counts.get(ctype, 0) + 1
            info = channel_meta.setdefault(ctype, {"policies": set(), "instances": set(), "is_group": False})
            info["policies"].add(str(mg.get("unknown_sender_policy") or "strict").lower())
            if mg.get("instance"):
                info["instances"].add(str(mg["instance"]))
            if mg.get("is_group"):
                info["is_group"] = True
        running = {a["id"] for a in agents if a["state"] == "running"}
        channels = []
        for ctype, count in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])):
            wired = agents_by_channel.get(ctype, set())
            meta = channel_meta.get(ctype, {"policies": {"strict"}, "instances": set(), "is_group": False})
            policies = meta["policies"]
            policy = (
                "public"
                if "public" in policies
                else "request_approval"
                if "request_approval" in policies
                else "strict"
            )
            channels.append(
                {
                    "id": ctype,
                    "label": channel_label(ctype),
                    "count": count,
                    "agent_ids": sorted(wired),
                    "active_agents": len(wired & running),
                    "policy": policy,
                    "open": policy == "public",
                    "is_group": bool(meta["is_group"]),
                    "instance": next(iter(sorted(meta["instances"])), None),
                }
            )
        edges = []
        seen = set()
        for dest in self._central["destinations"]:
            if dest.get("target_type") != "agent":
                continue
            src = dest.get("agent_group_id")
            tgt = dest.get("target_id")
            if src in group_ids and tgt in group_ids and src != tgt and (src, tgt) not in seen:
                seen.add((src, tgt))
                edges.append({"source": src, "target": tgt})
        return {"channels": channels, "edges": edges}

    def _agent_for_session(self, session_id: Optional[str]) -> Optional[str]:
        for session in self._sessions:
            if session.get("id") == session_id:
                return session.get("agent_group_id")
        return None

    def _config_drift(self, group: dict, cfg: dict) -> bool:
        on_disk = self.hygiene.container_config(group.get("folder") or "")
        if not isinstance(on_disk, dict):
            return False
        for disk_key, db_key in (("provider", "provider"), ("model", "model"), ("effort", "effort")):
            disk_value = on_disk.get(disk_key)
            db_value = cfg.get(db_key)
            if disk_value and db_value and str(disk_value) != str(db_value):
                return True
        disk_skills = on_disk.get("skills")
        if isinstance(disk_skills, str):
            disk_skills = [disk_skills]
        if isinstance(disk_skills, list):
            db_skills = [str(item) for item in (cfg.get("skills") or [])]
            if sorted(str(x) for x in disk_skills) != sorted(db_skills):
                return True
        return False

    def _build_pending(self) -> List[dict]:
        """Every queue that waits on a human: approvals, questions, channel/sender requests."""
        items: List[dict] = []
        mg_by_id = self._central.get("messaging_groups", {})
        for row in self._central.get("approvals", []):
            items.append(
                {
                    "id": f"approval-{row['approval_id']}",
                    "kind": "approval",
                    "title": (row.get("title") or "").strip()
                    or row.get("action")
                    or "Approval requested",
                    "detail": str(row.get("action") or ""),
                    "agent_id": row.get("agent_group_id"),
                    "source": channel_label(row.get("channel_type")) if row.get("channel_type") else None,
                    "subject": None,
                    "created_at": normalize_timestamp(row.get("created_at")),
                    "expires_at": normalize_timestamp(row.get("expires_at")),
                    "options": _pending_options(row.get("options_json")),
                }
            )
        for row in self._central.get("questions", []):
            options = _pending_options(row.get("options_json"))
            items.append(
                {
                    "id": f"question-{row['question_id']}",
                    "kind": "question",
                    "title": (row.get("title") or "").strip() or "Question for you",
                    "detail": f"{len(options)} choices" if options else "",
                    "agent_id": self._agent_for_session(row.get("session_id")),
                    "source": channel_label(row.get("channel_type")) if row.get("channel_type") else None,
                    "subject": None,
                    "created_at": normalize_timestamp(row.get("created_at")),
                    "expires_at": None,
                    "options": options,
                }
            )
        for row in self._central.get("channel_approvals", []):
            mg = mg_by_id.get(row.get("messaging_group_id")) or {}
            channel_type = mg.get("channel_type")
            items.append(
                {
                    "id": f"channel-{row['messaging_group_id']}",
                    "kind": "channel",
                    "title": (row.get("title") or "").strip() or "New channel request",
                    "detail": summarize(row.get("original_message") or ""),
                    "agent_id": row.get("agent_group_id"),
                    "source": channel_label(channel_type) if channel_type else None,
                    "subject": mg.get("name"),
                    "created_at": normalize_timestamp(row.get("created_at")),
                    "expires_at": None,
                    "options": [],
                }
            )
        for row in self._central.get("sender_approvals", []):
            mg = mg_by_id.get(row.get("messaging_group_id")) or {}
            channel_type = mg.get("channel_type")
            items.append(
                {
                    "id": f"sender-{row['id']}",
                    "kind": "sender",
                    "title": (row.get("title") or "").strip() or "New sender request",
                    "detail": summarize(row.get("original_message") or ""),
                    "agent_id": row.get("agent_group_id"),
                    "source": channel_label(channel_type) if channel_type else None,
                    "subject": row.get("sender_identity") or row.get("sender_name"),
                    "created_at": normalize_timestamp(row.get("created_at")),
                    "expires_at": None,
                    "options": [],
                }
            )
        items.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
        return items

    @staticmethod
    def _pending_alert(pending: List[dict]) -> Optional[dict]:
        if not pending:
            return None
        counts: Dict[str, int] = {}
        for item in pending:
            counts[item["kind"]] = counts.get(item["kind"], 0) + 1
        labels = (
            ("question", "question"),
            ("approval", "approval"),
            ("channel", "channel request"),
            ("sender", "new sender"),
        )
        parts = [f"{counts[kind]} {label}{'s' if counts[kind] != 1 else ''}" for kind, label in labels if counts.get(kind)]
        oldest = min((str(item.get("created_at")) for item in pending if item.get("created_at")), default="")
        oldest_epoch = _iso_to_epoch(oldest)
        if oldest_epoch:
            days = max(0, int((_now_epoch() - oldest_epoch) // 86400))
            parts.append(f"oldest {days}d")
        return {
            "id": "pending-decisions",
            "kind": "pending",
            "severity": "warning",
            "title": f"{len(pending)} decision{'s' if len(pending) != 1 else ''} waiting on you",
            "detail": " · ".join(parts),
            "agent_id": None,
        }

    def _build_exposure(self) -> dict:
        now = _now_epoch()
        recent_cut = now - 86_400
        items: List[dict] = []
        recent = 0
        messages_total = 0
        for row in self._central.get("unregistered", []):
            last_epoch = _iso_to_epoch(normalize_timestamp(row.get("last_seen")))
            if last_epoch is not None and last_epoch >= recent_cut:
                recent += 1
            count = int(row.get("message_count") or 0)
            messages_total += count
            items.append(
                {
                    "channel": channel_label(row.get("channel_type")),
                    "subject": row.get("sender_name") or row.get("platform_id"),
                    "reason": str(row.get("reason") or ""),
                    "messages": count,
                    "first_seen": normalize_timestamp(row.get("first_seen")),
                    "last_seen": normalize_timestamp(row.get("last_seen")),
                }
            )
        roles = self._central.get("roles", [])
        owners = sum(1 for r in roles if str(r.get("role") or "").lower() == "owner")
        admins = sum(1 for r in roles if str(r.get("role") or "").lower() == "admin")
        open_channels = sorted(
            {
                str(mg.get("channel_type") or "unknown")
                for mg in self._central.get("messaging_groups", {}).values()
                if str(mg.get("unknown_sender_policy") or "").lower() == "public"
            }
        )
        return {
            "unregistered_total": len(items),
            "unregistered_recent_24h": recent,
            "unregistered_messages": messages_total,
            "unregistered": items,
            "open_channels": open_channels,
            "owners": owners,
            "admins": admins,
            "users": int(self._central.get("users_total") or 0),
            "dm_mappings": int(self._central.get("dm_count") or 0),
            "memberships": int(self._central.get("memberships") or 0),
        }

    @staticmethod
    def _percentile(values: List[float], q: float) -> Optional[float]:
        if not values:
            return None
        ordered = sorted(values)
        index = min(len(ordered) - 1, max(0, int(round((len(ordered) - 1) * q))))
        return round(ordered[index], 1)

    def _build_delivery(self) -> dict:
        delivered = failed = latency_n = turns = scheduled = recurring = 0
        latency_sum = 0.0
        turn_latencies: List[float] = []
        next_wake: Optional[str] = None
        for watcher in self._watchers.values():
            m = watcher.metrics()
            delivered += int(m.get("delivered_today") or 0)
            failed += int(m.get("failed_today") or 0)
            latency_sum += float(m.get("delivery_latency_sum") or 0.0)
            latency_n += int(m.get("delivery_latency_n") or 0)
            turn_latencies.extend(float(x) for x in (m.get("turn_latencies") or []))
            scheduled += int(m.get("scheduled_pending") or 0)
            recurring += int(m.get("recurring_tasks") or 0)
            nw = m.get("next_wake_at")
            if nw and (next_wake is None or str(nw) < str(next_wake)):
                next_wake = str(nw)
        total = delivered + failed
        return {
            "delivered_today": delivered,
            "failed_today": failed,
            "success_percent": round(100.0 * delivered / total, 1) if total else None,
            "avg_latency_ms": round(latency_sum / latency_n, 1) if latency_n else None,
            "turns_today": len(turn_latencies),
            "turn_p50_ms": self._percentile(turn_latencies, 0.5),
            "turn_p95_ms": self._percentile(turn_latencies, 0.95),
            "scheduled_pending": scheduled,
            "recurring_tasks": recurring,
            "next_wake_at": next_wake,
        }

    def _build_alerts(
        self,
        agents: List[dict],
        source_ok: bool = True,
        pending: Optional[List[dict]] = None,
        exposure: Optional[dict] = None,
        hygiene: Optional[dict] = None,
        instance: Optional[dict] = None,
    ) -> List[dict]:
        alerts: List[dict] = []
        hygiene = hygiene or {}
        now_epoch = _now_epoch()
        breaker_epoch = _iso_to_epoch(normalize_timestamp(hygiene.get("breaker_at")))
        if breaker_epoch is not None and now_epoch - breaker_epoch <= 86_400:
            hours = max(0, round((now_epoch - breaker_epoch) / 3600))
            attempt = hygiene.get("breaker_attempt")
            alerts.append(
                {
                    "id": "circuit-breaker",
                    "kind": "hygiene",
                    "severity": "warning",
                    "title": "Circuit breaker tripped"
                    + (f" (attempt {attempt})" if attempt else "")
                    + f" {hours}h ago",
                    "detail": "NanoClaw recorded a circuit-breaker trip recently",
                    "agent_id": None,
                }
            )
        backup_age = hygiene.get("backup_age_days")
        if backup_age is not None and backup_age > self.backup_stale_days:
            alerts.append(
                {
                    "id": "backup-stale",
                    "kind": "hygiene",
                    "severity": "warning",
                    "title": f"Last full backup is {backup_age:.0f} days old",
                    "detail": f"Threshold {self.backup_stale_days} days — check the backup job",
                    "agent_id": None,
                }
            )
        upgrade_version = hygiene.get("upgrade_version")
        running_version = (instance or {}).get("version")
        if upgrade_version and running_version and str(upgrade_version) != str(running_version):
            alerts.append(
                {
                    "id": "version-drift",
                    "kind": "hygiene",
                    "severity": "warning",
                    "title": f"Version drift: running {running_version}, upgraded to {upgrade_version}",
                    "detail": "NanoClaw may need a restart after the last upgrade",
                    "agent_id": None,
                }
            )
        drifted = [a["label"] for a in agents if a.get("config_drift")]
        if drifted:
            alerts.append(
                {
                    "id": "config-drift",
                    "kind": "hygiene",
                    "severity": "warning",
                    "title": f"Config drift on {len(drifted)} agent{'s' if len(drifted) > 1 else ''}",
                    "detail": ", ".join(drifted[:5]) + (" …" if len(drifted) > 5 else ""),
                    "agent_id": None,
                }
            )
        pending_alert = self._pending_alert(pending or [])
        if pending_alert:
            alerts.append(pending_alert)
        exposure = exposure or {}
        open_risky = [c for c in exposure.get("open_channels", []) if c != "cli"]
        if open_risky:
            alerts.append(
                {
                    "id": "open-channel",
                    "kind": "exposure",
                    "severity": "warning",
                    "title": f"Open channel{'s' if len(open_risky) > 1 else ''}: "
                    + ", ".join(channel_label(c) for c in open_risky),
                    "detail": "Unknown senders are accepted without approval",
                    "agent_id": None,
                }
            )
        if exposure.get("unregistered_recent_24h"):
            alerts.append(
                {
                    "id": "unregistered-senders",
                    "kind": "exposure",
                    "severity": "warning",
                    "title": f"{exposure['unregistered_recent_24h']} unknown sender"
                    f"{'s' if exposure['unregistered_recent_24h'] > 1 else ''} messaged in the last 24h",
                    "detail": f"{exposure.get('unregistered_total', 0)} total · "
                    f"{exposure.get('unregistered_messages', 0)} messages",
                    "agent_id": None,
                }
            )
        for agent in agents:
            tool = agent.get("current_tool")
            elapsed = agent.get("tool_elapsed_ms")
            declared = (self._tool_runtime.get(agent["id"]) or {}).get("declared_timeout_ms")
            if tool and elapsed is not None:
                if declared and elapsed > int(declared):
                    alerts.append(
                        {
                            "id": f"tool-timeout-{agent['id']}",
                            "kind": "stuck",
                            "severity": "error",
                            "title": f"{agent['label']} {tool} exceeded its timeout",
                            "detail": f"Running for {int(elapsed / 1000)}s (timeout {int(declared / 1000)}s)",
                            "agent_id": agent["id"],
                        }
                    )
                elif elapsed > 5 * 60 * 1000:
                    alerts.append(
                        {
                            "id": f"tool-long-{agent['id']}",
                            "kind": "stuck",
                            "severity": "warning",
                            "title": f"{agent['label']} {tool} running for {int(elapsed / 60000)}m",
                            "detail": "Tool has been running longer than 5 minutes",
                            "agent_id": agent["id"],
                        }
                    )
            pct = agent.get("context_percent")
            if pct is not None and pct >= 85:
                alerts.append(
                    {
                        "id": f"context-{agent['id']}",
                        "kind": "context",
                        "severity": "error" if pct >= 95 else "warning",
                        "title": f"{agent['label']} context at {pct:.0f}%",
                        "detail": f"{agent.get('context_tokens') or 0:,} of {agent.get('context_limit') or 0:,} tokens",
                        "agent_id": agent["id"],
                    }
                )
        recent_errors = self.logs_tailer.recent_error_count(80)
        if recent_errors:
            alerts.append(
                {
                    "id": "log-errors",
                    "kind": "log",
                    "severity": "warning",
                    "title": f"{recent_errors} recent error line(s) in nanoclaw.log",
                    "detail": "Open Operations → Logs for the tail.",
                }
            )
        if not source_ok:
            alerts.append(
                {
                    "id": "source-degraded",
                    "kind": "source",
                    "severity": "error",
                    "title": "Live source degraded",
                    "detail": "Some nanoclaw data could not be read.",
                }
            )
        # Keep the banner ordered by who should act: pending decisions first,
        # then exposure, then instance hygiene, then everything else.
        priority = {"pending": 0, "exposure": 1, "hygiene": 2}
        alerts.sort(key=lambda alert: priority.get(str(alert.get("kind")), 3))
        return alerts

    def snapshot(self) -> dict:
        now = _now_epoch()
        primary = self._primary_agent_ids()
        agents = [self._build_agent(g, primary, now) for g in self._central["groups"]]
        topology = self._build_topology(agents, primary)
        usage = self.usage.summary()
        system = self.host.sample()
        system["active_sessions"] = sum(1 for a in agents if a.get("active"))
        system["total_sessions"] = len(self._sessions)
        instance = instance_info(self.root)
        pending = self._build_pending()
        exposure = self._build_exposure()
        delivery = self._build_delivery()
        hygiene = self.hygiene.sample()
        system["circuit_breaker_at"] = hygiene.get("breaker_at")
        system["breaker_attempt"] = hygiene.get("breaker_attempt")
        system["backup_at"] = hygiene.get("backup_at")
        system["backup_age_days"] = hygiene.get("backup_age_days")
        system["error_log_bytes"] = hygiene.get("error_log_bytes", 0)
        system["error_log_recent"] = hygiene.get("error_log_recent", 0)
        instance["upgrade_version"] = hygiene.get("upgrade_version")
        instance["upgrade_at"] = hygiene.get("upgrade_at")
        instance["schema_version"] = hygiene.get("schema_version")
        instance["onecli_versions"] = hygiene.get("onecli_versions", {})
        return {
            "schema_version": SCHEMA_VERSION,
            "generated_at": utc_now_iso(),
            "source": {"mode": "live", "ok": True, "detail": f"reading {self.root.name}"},
            "instance": instance,
            "agents": agents,
            "topology": topology,
            "usage": usage,
            "system": system,
            "alerts": self._build_alerts(
                agents, pending=pending, exposure=exposure, hygiene=hygiene, instance=instance
            ),
            "pending": pending,
            "exposure": exposure,
            "delivery": delivery,
        }

    async def stream(self):
        if not self._pending_history:
            self._pending_history = self._seed_history()
            for event in reversed(self._pending_history):
                yield activity_frame(event)
            self._pending_history = []
        while True:
            started = time.monotonic()
            try:
                self._apply_central()
            except (SchemaError, sqlite3.DatabaseError) as exc:
                log.warning("central_refresh_failed", error=str(exc))
            self.usage.poll()
            self.logs_tailer.poll()
            now_ms = int(time.time() * 1000)
            opencode_events = self.opencode.poll(now_ms=now_ms)
            tick: Dict[str, dict] = {}
            for sid, watcher in list(self._watchers.items()):
                tick[sid] = watcher.poll()
            events = self._collect_events(tick)
            for item in opencode_events:
                gid = item.get("agent_id")
                if not gid or gid not in self._groups:
                    continue
                events.append(
                    ActivityEvent(
                        id=str(uuid4()),
                        timestamp=item["timestamp"],
                        kind=item["kind"],
                        source=self._label(gid),
                        target="tool",
                        source_node=self._agent_node(gid),
                        target_node="tool",
                        summary=item["summary"],
                        status=item["status"],
                        agent_id=gid,
                        tool=item.get("tool"),
                        duration_ms=item.get("duration_ms"),
                    )
                )
                self._bump_activity(gid, item["timestamp"])

            # New pending decisions -> activity events (only items that appear after startup)
            for item in self._build_pending():
                if item["id"] in self._seen_pending:
                    continue
                self._seen_pending.add(item["id"])
                agent_id = item.get("agent_id")
                kind = "question" if item["kind"] == "question" else "approval"
                events.append(
                    ActivityEvent(
                        id=str(uuid4()),
                        timestamp=item.get("created_at") or utc_now_iso(),
                        kind=kind,
                        source=self._label(agent_id) if agent_id else (item.get("source") or "NanoClaw"),
                        target="admin",
                        summary=item.get("title") or "Decision requested",
                        status="pending",
                        agent_id=agent_id,
                        source_node=self._agent_node(agent_id) if agent_id else None,
                        target_node="admin",
                    )
                )
            for event in sorted(events, key=lambda e: e.timestamp):
                yield activity_frame(event)
            yield snapshot_frame(self.snapshot())
            elapsed = time.monotonic() - started
            await asyncio.sleep(max(0.05, self.poll_interval_s - elapsed))

    # -------------------------------------------------------------- REST reads

    def _memory_stats(self, folder: str) -> Dict[str, object]:
        """Count markdown memory files for an agent folder (cached for 60 s)."""
        if not folder:
            return {"files": 0, "updated_at": None}
        now = time.monotonic()
        cached = self._memory_cache.get(folder)
        if cached and now - cached[0] < 60:
            return cached[1]
        files = 0
        newest = 0.0
        base = self.root / "groups" / folder / "memory"
        if base.is_dir():
            try:
                for dirpath, _dirnames, filenames in os.walk(base):
                    for name in filenames:
                        files += 1
                        try:
                            newest = max(newest, (Path(dirpath) / name).stat().st_mtime)
                        except OSError:
                            pass
            except OSError:
                pass
        updated = (
            datetime.fromtimestamp(newest, tz=timezone.utc).isoformat().replace("+00:00", "Z")
            if newest
            else None
        )
        result = {"files": files, "updated_at": updated}
        self._memory_cache[folder] = (now, result)
        return result

    def _agent_folder(self, agent_id: str) -> Optional[str]:
        for group in self._central.get("groups", []):
            if group.get("id") == agent_id:
                return group.get("folder")
        return None

    def agent_logs(self, agent_id: str, limit: int = 200) -> Optional[List[dict]]:
        folder = self._agent_folder(agent_id)
        if folder is None:
            return None
        log_dir = self.root / "logs" / "groups" / folder
        paths: List[Path] = []
        if log_dir.is_dir():
            try:
                paths = sorted(
                    (p for p in log_dir.iterdir() if p.is_file() and p.name.startswith("container.log")),
                    key=lambda p: p.stat().st_mtime,
                )
            except OSError:
                paths = []
        lines: List[dict] = []
        for path in paths:
            try:
                with path.open("rb") as fh:
                    if path.stat().st_size > 256 * 1024:
                        fh.seek(-256 * 1024, os.SEEK_END)
                        fh.readline()
                    data = fh.read()
            except OSError:
                continue
            for raw in data.decode("utf-8", errors="replace").splitlines():
                entry = parse_line(raw)
                if entry:
                    lines.append(entry)
        return lines[-limit:]

    def agent_tool_output(self, agent_id: str) -> Optional[dict]:
        sid = self._agent_last_session.get(agent_id)
        if not sid:
            return None
        base = self.sessions_root / agent_id / sid / "opencode-xdg" / "opencode" / "tool-output"
        if not base.is_dir():
            return None
        try:
            files = [p for p in base.iterdir() if p.is_file()]
        except OSError:
            return None
        if not files:
            return None
        newest = max(files, key=lambda p: p.stat().st_mtime)
        try:
            data = newest.read_bytes()[:8192]
        except OSError:
            return None
        text = " ".join(data.decode("utf-8", errors="replace").split())[:400]
        return {
            "name": newest.name,
            "timestamp": datetime.fromtimestamp(newest.stat().st_mtime, tz=timezone.utc)
            .isoformat()
            .replace("+00:00", "Z"),
            "excerpt": redact_command(text),
        }

    def logs(self, limit: int = 200, level: Optional[str] = None) -> List[dict]:
        self.logs_tailer.poll()
        return self.logs_tailer.tail(limit=limit, level=level)

    def agent_messages(self, agent_id: str, limit: int = 50) -> Optional[List[dict]]:
        if agent_id not in self._groups:
            return None
        rows: List[dict] = []
        sessions = [s for s in self._sessions if s["agent_group_id"] == agent_id]
        sessions.sort(key=lambda s: str(s.get("last_active") or ""), reverse=True)
        for session in sessions[:3]:
            watcher = self._watchers.get(session["id"])
            if watcher is None:
                continue
            inbound, outbound = watcher.recent_rows(limit=limit)
            for row in inbound:
                content = extract_text(row.get("content"))
                if not content:
                    continue
                source_label = channel_label(row.get("channel_type")) if row.get("channel_type") else "User"
                if row.get("source_session_id"):
                    src = next((s for s in self._sessions if s["id"] == row["source_session_id"]), None)
                    source_label = self._label(src["agent_group_id"]) if src else "Agent"
                rows.append(
                    {
                        "id": row["id"],
                        "timestamp": normalize_timestamp(row.get("timestamp")),
                        "direction": "in",
                        "source": source_label,
                        "target": self._label(agent_id),
                        "content": content[:4000],
                        "status": row.get("status"),
                    }
                )
            for row in outbound:
                content = extract_text(row.get("content"))
                if not content:
                    continue
                target_label, _ = self._outbound_target(row, None)
                rows.append(
                    {
                        "id": row["id"],
                        "timestamp": normalize_timestamp(row.get("timestamp")),
                        "direction": "out",
                        "source": self._label(agent_id),
                        "target": target_label,
                        "content": content[:4000],
                    }
                )
        rows.sort(key=lambda r: str(r.get("timestamp") or ""), reverse=True)
        return rows[:limit]

    def config_groups(self) -> List[dict]:
        return collect_config_groups(self.root)

    def config_file(self, path: str) -> Optional[dict]:
        return read_config_file(self.root, path)


def _session_rank(row: dict) -> tuple:
    status = row.get("container_status") or ""
    active = row.get("status") or "active"
    return (
        1 if status == "running" else 0,
        1 if active == "active" else 0,
        str(row.get("last_active") or ""),
    )
