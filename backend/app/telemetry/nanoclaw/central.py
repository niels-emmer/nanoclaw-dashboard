"""Read-only reader for nanoclaw's central v2.db with an explicit schema probe."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any, Dict, List, Optional

REQUIRED_TABLES = (
    "agent_groups",
    "sessions",
    "container_configs",
    "messaging_groups",
    "messaging_group_agents",
    "agent_destinations",
)
OPTIONAL_TABLES = (
    "pending_approvals",
    "pending_questions",
    "pending_channel_approvals",
    "pending_sender_approvals",
    "unregistered_senders",
    "user_roles",
    "user_dms",
    "agent_group_members",
    "users",
)


class SchemaError(RuntimeError):
    """The nanoclaw database is missing tables/columns this reader needs."""


def _connect_ro(path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=2.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA query_only=ON")
    return conn


class CentralReader:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        if not db_path.is_file():
            raise SchemaError(f"central database not found: {db_path.name}")
        self.tables, self.columns = self._probe()

    def _probe(self) -> tuple[set[str], Dict[str, set[str]]]:
        conn = _connect_ro(self.db_path)
        try:
            tables = {
                row["name"]
                for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
            }
            missing = [t for t in REQUIRED_TABLES if t not in tables]
            if missing:
                raise SchemaError("missing tables: " + ", ".join(missing))
            columns: Dict[str, set[str]] = {}
            for table in REQUIRED_TABLES + OPTIONAL_TABLES:
                if table not in tables:
                    continue
                columns[table] = {
                    row["name"] for row in conn.execute(f"PRAGMA table_info({table})")
                }
            return tables, columns
        finally:
            conn.close()

    def _has(self, table: str, *columns: str) -> bool:
        if table not in self.tables:
            return False
        cols = self.columns.get(table, set())
        return all(col in cols for col in columns)

    def refresh(self) -> Dict[str, Any]:
        conn = _connect_ro(self.db_path)
        try:
            groups = [
                dict(row)
                for row in conn.execute(
                    "SELECT id, name, folder, agent_provider FROM agent_groups ORDER BY name COLLATE NOCASE"
                )
            ]
            configs: Dict[str, Dict[str, Any]] = {}
            if self._has("container_configs", "agent_group_id", "provider", "model", "skills"):
                cc_cols = self.columns.get("container_configs", set())
                cc_select = "agent_group_id, provider, model, skills, assistant_name"
                for optional in ("effort", "mcp_servers", "additional_mounts", "image_tag"):
                    if optional in cc_cols:
                        cc_select += f", {optional}"
                for row in conn.execute(f"SELECT {cc_select} FROM container_configs"):
                    keys = set(row.keys())
                    configs[row["agent_group_id"]] = {
                        "provider": row["provider"],
                        "model": row["model"],
                        "assistant_name": row["assistant_name"],
                        "skills": _parse_skills(row["skills"]),
                        "effort": row["effort"] if "effort" in keys else None,
                        "mcp_servers": _json_object_keys(row["mcp_servers"]) if "mcp_servers" in keys else [],
                        "mounts": _json_mount_paths(row["additional_mounts"])
                        if "additional_mounts" in keys
                        else [],
                        "image_tag": row["image_tag"] if "image_tag" in keys else None,
                    }
            sessions = []
            session_cols = self.columns.get("sessions", set())
            select = "id, agent_group_id, container_status, last_active"
            if "status" in session_cols:
                select += ", status"
            if "messaging_group_id" in session_cols:
                select += ", messaging_group_id"
            for row in conn.execute(f"SELECT {select} FROM sessions ORDER BY last_active DESC"):
                sessions.append(dict(row))

            messaging_groups: Dict[str, Dict[str, Any]] = {}
            mg_cols = self.columns.get("messaging_groups", set())
            mg_select = "id, channel_type, name, platform_id"
            for optional in ("instance", "is_group", "unknown_sender_policy", "denied_at"):
                if optional in mg_cols:
                    mg_select += f", {optional}"
            for row in conn.execute(f"SELECT {mg_select} FROM messaging_groups"):
                messaging_groups[row["id"]] = dict(row)

            wirings = [
                dict(row)
                for row in conn.execute(
                    "SELECT messaging_group_id, agent_group_id FROM messaging_group_agents"
                )
            ]
            destinations = []
            if self._has("agent_destinations", "agent_group_id", "target_type", "target_id"):
                destinations = [
                    dict(row)
                    for row in conn.execute(
                        "SELECT agent_group_id, target_type, target_id, local_name FROM agent_destinations"
                    )
                ]
            approvals: List[Dict[str, Any]] = []
            if self._has("pending_approvals", "approval_id", "action", "status", "created_at"):
                select = "approval_id, action, status, created_at, agent_group_id, title"
                if "session_id" in self.columns.get("pending_approvals", set()):
                    select += ", session_id"
                for optional in ("expires_at", "channel_type", "payload", "options_json"):
                    if optional in self.columns.get("pending_approvals", set()):
                        select += f", {optional}"
                approvals = [
                    dict(row)
                    for row in conn.execute(
                        f"SELECT {select} FROM pending_approvals WHERE status = 'pending' ORDER BY created_at DESC LIMIT 50"
                    )
                ]

            questions: List[Dict[str, Any]] = []
            if self._has("pending_questions", "question_id", "title", "created_at"):
                select = "question_id, session_id, title, options_json, created_at"
                if "channel_type" in self.columns.get("pending_questions", set()):
                    select += ", channel_type"
                questions = [
                    dict(row)
                    for row in conn.execute(
                        f"SELECT {select} FROM pending_questions ORDER BY created_at DESC LIMIT 50"
                    )
                ]

            channel_approvals: List[Dict[str, Any]] = []
            if self._has("pending_channel_approvals", "messaging_group_id", "created_at"):
                select = "messaging_group_id, agent_group_id, title, created_at"
                if "original_message" in self.columns.get("pending_channel_approvals", set()):
                    select += ", original_message"
                channel_approvals = [
                    dict(row)
                    for row in conn.execute(
                        f"SELECT {select} FROM pending_channel_approvals ORDER BY created_at DESC LIMIT 50"
                    )
                ]

            sender_approvals: List[Dict[str, Any]] = []
            if self._has("pending_sender_approvals", "id", "created_at"):
                select = "id, messaging_group_id, agent_group_id, sender_identity, title, created_at"
                for optional in ("sender_name", "original_message"):
                    if optional in self.columns.get("pending_sender_approvals", set()):
                        select += f", {optional}"
                sender_approvals = [
                    dict(row)
                    for row in conn.execute(
                        f"SELECT {select} FROM pending_sender_approvals ORDER BY created_at DESC LIMIT 50"
                    )
                ]
            unregistered: List[Dict[str, Any]] = []
            if self._has("unregistered_senders", "channel_type", "platform_id", "last_seen"):
                select = "channel_type, platform_id, sender_name, reason, message_count, first_seen, last_seen"
                for optional in ("messaging_group_id", "agent_group_id"):
                    if optional in self.columns.get("unregistered_senders", set()):
                        select += f", {optional}"
                unregistered = [
                    dict(row)
                    for row in conn.execute(
                        f"SELECT {select} FROM unregistered_senders ORDER BY last_seen DESC LIMIT 100"
                    )
                ]

            roles: List[Dict[str, Any]] = []
            if self._has("user_roles", "role"):
                ur_cols = self.columns.get("user_roles", set())
                select = "role"
                for optional in ("user_id", "agent_group_id", "granted_at"):
                    if optional in ur_cols:
                        select += f", {optional}"
                roles = [dict(row) for row in conn.execute(f"SELECT {select} FROM user_roles")]

            users_total = 0
            if self._has("users", "id"):
                row = conn.execute("SELECT COUNT(*) AS n FROM users").fetchone()
                users_total = int(row["n"] or 0) if row else 0

            dm_count = 0
            if self._has("user_dms", "user_id"):
                row = conn.execute("SELECT COUNT(*) AS n FROM user_dms").fetchone()
                dm_count = int(row["n"] or 0) if row else 0

            memberships = 0
            if self._has("agent_group_members", "agent_group_id"):
                row = conn.execute("SELECT COUNT(*) AS n FROM agent_group_members").fetchone()
                memberships = int(row["n"] or 0) if row else 0

            return {
                "groups": groups,
                "configs": configs,
                "sessions": sessions,
                "messaging_groups": messaging_groups,
                "wirings": wirings,
                "destinations": destinations,
                "approvals": approvals,
                "questions": questions,
                "channel_approvals": channel_approvals,
                "sender_approvals": sender_approvals,
                "unregistered": unregistered,
                "roles": roles,
                "users_total": users_total,
                "dm_count": dm_count,
                "memberships": memberships,
            }
        finally:
            conn.close()

    def session_db_path(self, sessions_root: Path, agent_group_id: str, session_id: str) -> Path:
        return sessions_root / agent_group_id / session_id


def _json_object_keys(raw: Any) -> List[str]:
    """Top-level names only (MCP server names); values can carry inline credentials."""
    if raw is None:
        return []
    try:
        parsed = json.loads(raw) if isinstance(raw, str) else raw
    except (json.JSONDecodeError, TypeError):
        return []
    if isinstance(parsed, dict):
        return sorted(str(key) for key in parsed.keys())
    return []


def _json_mount_paths(raw: Any) -> List[str]:
    """Container-side mount paths only — host paths are private to the host."""
    if raw is None:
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
            path = entry.get("containerPath") or entry.get("container_path")
            if path:
                out.append(str(path))
        elif isinstance(entry, str) and entry:
            out.append(entry)
    return out


def _parse_skills(raw: Any) -> List[str]:
    if raw is None:
        return []
    try:
        parsed = json.loads(raw) if isinstance(raw, str) else raw
    except (json.JSONDecodeError, TypeError):
        return [str(raw)]
    if isinstance(parsed, list):
        return [str(item) for item in parsed]
    if isinstance(parsed, str):
        return [parsed]
    return []
