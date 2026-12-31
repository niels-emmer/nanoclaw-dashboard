"""Build a minimal nanoclaw checkout fixture for tests."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path


def make_nanoclaw_fixture(root: Path) -> Path:
    data = root / "data"
    sessions_root = data / "v2-sessions"
    session_dir = sessions_root / "ag-main" / "sess-1"
    session_dir.mkdir(parents=True)
    (root / "logs").mkdir(parents=True)
    (root / "groups" / "main").mkdir(parents=True)
    (root / "groups" / "main" / "instructions.prepend.md").write_text("# Main\nBe helpful.\n")
    (root / "AGENTS.md").write_text("# Root\n")
    (root / "package.json").write_text(json.dumps({"name": "nanoclaw", "version": "9.9.9"}))

    db = sqlite3.connect(data / "v2.db")
    db.executescript(
        """
        CREATE TABLE agent_groups (id TEXT PRIMARY KEY, name TEXT, folder TEXT, agent_provider TEXT, created_at TEXT);
        INSERT INTO agent_groups VALUES ('ag-main', 'Marvin', 'main', 'claude', '2026-01-01');
        INSERT INTO agent_groups VALUES ('ag-worker', 'Researcher', 'researcher', 'claude', '2026-01-01');
        CREATE TABLE container_configs (agent_group_id TEXT PRIMARY KEY, provider TEXT, model TEXT, skills TEXT, assistant_name TEXT);
        INSERT INTO container_configs VALUES ('ag-main', 'claude', 'claude-sonnet-4-5', '"all"', 'Marvin');
        INSERT INTO container_configs VALUES ('ag-worker', 'claude', 'claude-haiku-4-5', '["search"]', 'Researcher');
        CREATE TABLE sessions (id TEXT PRIMARY KEY, agent_group_id TEXT, messaging_group_id TEXT, thread_id TEXT, agent_provider TEXT, status TEXT, container_status TEXT, last_active TEXT, created_at TEXT);
        INSERT INTO sessions VALUES ('sess-1', 'ag-main', 'mg-1', NULL, 'claude', 'active', 'running', '2026-12-31T10:00:00Z', '2026-12-01T00:00:00Z');
        CREATE TABLE messaging_groups (id TEXT PRIMARY KEY, channel_type TEXT, platform_id TEXT, instance TEXT, name TEXT, is_group INTEGER, created_at TEXT);
        INSERT INTO messaging_groups VALUES ('mg-1', 'whatsapp', '123', 'whatsapp', 'Chat', 0, '2026-01-01');
        INSERT INTO messaging_groups VALUES ('mg-2', 'matrix', '456', 'matrix', 'Room', 1, '2026-01-01');
        CREATE TABLE messaging_group_agents (id TEXT PRIMARY KEY, messaging_group_id TEXT, agent_group_id TEXT, priority INTEGER, created_at TEXT);
        INSERT INTO messaging_group_agents VALUES ('w-1', 'mg-1', 'ag-main', 0, '2026-01-01');
        INSERT INTO messaging_group_agents VALUES ('w-2', 'mg-2', 'ag-main', 0, '2026-01-01');
        CREATE TABLE agent_destinations (agent_group_id TEXT, local_name TEXT, target_type TEXT, target_id TEXT, created_at TEXT, PRIMARY KEY (agent_group_id, local_name));
        INSERT INTO agent_destinations VALUES ('ag-main', 'researcher', 'agent', 'ag-worker', '2026-01-01');
        CREATE TABLE pending_approvals (approval_id TEXT PRIMARY KEY, action TEXT, status TEXT, created_at TEXT, agent_group_id TEXT, title TEXT);
        INSERT INTO pending_approvals VALUES ('ap-1', 'add_mcp_server', 'pending', '2026-12-31T09:00:00Z', 'ag-main', 'Add calendar MCP');
        """
    )
    db.commit()
    db.close()

    sdb = sqlite3.connect(session_dir / "inbound.db")
    sdb.executescript(
        """
        CREATE TABLE messages_in (id TEXT PRIMARY KEY, seq INTEGER, kind TEXT, timestamp TEXT, status TEXT, tries INTEGER, channel_type TEXT, content TEXT, source_session_id TEXT);
        CREATE TABLE delivered (message_out_id TEXT PRIMARY KEY, platform_message_id TEXT, status TEXT, delivered_at TEXT);
        """
    )
    sdb.commit()
    sdb.close()
    odb = sqlite3.connect(session_dir / "outbound.db")
    odb.executescript(
        """
        CREATE TABLE messages_out (id TEXT PRIMARY KEY, seq INTEGER, in_reply_to TEXT, timestamp TEXT, kind TEXT, channel_type TEXT, content TEXT);
        CREATE TABLE processing_ack (message_id TEXT PRIMARY KEY, status TEXT, status_changed TEXT);
        CREATE TABLE container_state (id INTEGER PRIMARY KEY, current_tool TEXT, tool_declared_timeout_ms INTEGER, tool_started_at TEXT, updated_at TEXT);
        INSERT INTO container_state VALUES (1, 'Bash', 60000, '2026-12-31T10:00:00Z', '2026-12-31T10:00:00Z');
        """
    )
    odb.commit()
    odb.close()
    (session_dir / ".heartbeat").write_text("")

    # Today's usage JSONL for ag-main (timestamp today UTC)
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    jsonl_dir = sessions_root / "ag-main" / ".claude-shared" / "projects" / "-workspace-agent"
    jsonl_dir.mkdir(parents=True)
    entries = [
        {
            "type": "assistant",
            "timestamp": now,
            "message": {
                "id": "msg-1",
                "model": "claude-sonnet-4-5",
                "usage": {
                    "input_tokens": 100,
                    "output_tokens": 50,
                    "cache_read_input_tokens": 2000,
                    "cache_creation_input_tokens": 300,
                },
            },
        }
    ]
    (jsonl_dir / "session.jsonl").write_text("\n".join(json.dumps(e) for e in entries) + "\n")

    (root / "logs" / "nanoclaw.log").write_text(
        "[10:00:00.000] INFO NanoClaw started\n[10:00:01.000] ERROR something broke\n"
    )
    return root
