"""Build a minimal nanoclaw checkout fixture for tests."""

from __future__ import annotations

import json
import sqlite3
import time
from datetime import datetime, timedelta, timezone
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
        CREATE TABLE schema_version (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied TEXT NOT NULL);
        INSERT INTO schema_version VALUES (17, 'core', '2026-01-01');
        CREATE TABLE agent_groups (id TEXT PRIMARY KEY, name TEXT, folder TEXT, agent_provider TEXT, created_at TEXT);
        INSERT INTO agent_groups VALUES ('ag-main', 'Marvin', 'main', 'claude', '2026-01-01');
        INSERT INTO agent_groups VALUES ('ag-worker', 'Researcher', 'researcher', 'claude', '2026-01-01');
        CREATE TABLE container_configs (agent_group_id TEXT PRIMARY KEY, provider TEXT, model TEXT, skills TEXT, assistant_name TEXT, effort TEXT, mcp_servers TEXT, additional_mounts TEXT);
        INSERT INTO container_configs VALUES ('ag-main', 'claude', 'claude-sonnet-4-5', '"all"', 'Marvin', 'high', '{"calendar":{"command":"cal","env":{"TOKEN":"secret"}},"weather":{"command":"weather"}}', '[{"hostPath":"/home/x/.cal","containerPath":".calendar-mcp","readonly":false}]');
        INSERT INTO container_configs VALUES ('ag-worker', 'claude', 'claude-haiku-4-5', '["search"]', 'Researcher', 'low', '{}', '[]');
        CREATE TABLE sessions (id TEXT PRIMARY KEY, agent_group_id TEXT, messaging_group_id TEXT, thread_id TEXT, agent_provider TEXT, status TEXT, container_status TEXT, last_active TEXT, created_at TEXT);
        INSERT INTO sessions VALUES ('sess-1', 'ag-main', 'mg-1', NULL, 'claude', 'active', 'running', '2026-12-31T10:00:00Z', '2026-12-01T00:00:00Z');
        CREATE TABLE messaging_groups (id TEXT PRIMARY KEY, channel_type TEXT, platform_id TEXT, instance TEXT, name TEXT, is_group INTEGER, created_at TEXT, unknown_sender_policy TEXT, denied_at TEXT);
        INSERT INTO messaging_groups VALUES ('mg-1', 'whatsapp', '123', 'whatsapp', 'Chat', 0, '2026-01-01', 'request_approval', NULL);
        INSERT INTO messaging_groups VALUES ('mg-2', 'matrix', '456', 'matrix', 'Room', 1, '2026-01-01', 'strict', NULL);
        INSERT INTO messaging_groups VALUES ('mg-9', 'telegram', '789', 'telegram', 'New chat', 0, '2026-01-01', 'public', NULL);
        CREATE TABLE users (id TEXT PRIMARY KEY, kind TEXT, display_name TEXT, created_at TEXT);
        INSERT INTO users VALUES ('u-1', 'whatsapp', 'Owner', '2026-01-01');
        INSERT INTO users VALUES ('u-2', 'whatsapp', 'Friend', '2026-01-01');
        CREATE TABLE user_roles (user_id TEXT, role TEXT, agent_group_id TEXT, granted_by TEXT, granted_at TEXT);
        INSERT INTO user_roles VALUES ('u-1', 'owner', NULL, NULL, '2026-01-01');
        INSERT INTO user_roles VALUES ('u-2', 'admin', NULL, 'u-1', '2026-01-02');
        CREATE TABLE agent_group_members (user_id TEXT, agent_group_id TEXT, added_by TEXT, added_at TEXT);
        INSERT INTO agent_group_members VALUES ('u-2', 'ag-main', 'u-1', '2026-01-02');
        CREATE TABLE user_dms (user_id TEXT, channel_type TEXT, messaging_group_id TEXT, resolved_at TEXT);
        INSERT INTO user_dms VALUES ('u-1', 'whatsapp', 'mg-1', '2026-01-01');
        CREATE TABLE unregistered_senders (channel_type TEXT, platform_id TEXT, user_id TEXT, sender_name TEXT, reason TEXT, messaging_group_id TEXT, agent_group_id TEXT, message_count INTEGER NOT NULL DEFAULT 1, first_seen TEXT, last_seen TEXT, PRIMARY KEY (channel_type, platform_id));
        INSERT INTO unregistered_senders VALUES ('whatsapp', '31645012364@s.whatsapp.net', '31645012364@s.whatsapp.net', '31645012364@s.whatsapp.net', 'no_agent_wired', 'mg-1', 'ag-main', 87, '2026-08-28T19:20:01.341Z', '2027-01-01T11:47:03.861Z');
        INSERT INTO unregistered_senders VALUES ('whatsapp', '31615114399@s.whatsapp.net', '31615114399@s.whatsapp.net', '31615114399@s.whatsapp.net', 'no_agent_wired', NULL, NULL, 450, '2026-07-04T10:01:44.909Z', '2026-12-20T19:47:27.307Z');
        CREATE TABLE messaging_group_agents (id TEXT PRIMARY KEY, messaging_group_id TEXT, agent_group_id TEXT, priority INTEGER, created_at TEXT);
        INSERT INTO messaging_group_agents VALUES ('w-1', 'mg-1', 'ag-main', 0, '2026-01-01');
        INSERT INTO messaging_group_agents VALUES ('w-2', 'mg-2', 'ag-main', 0, '2026-01-01');
        CREATE TABLE agent_destinations (agent_group_id TEXT, local_name TEXT, target_type TEXT, target_id TEXT, created_at TEXT, PRIMARY KEY (agent_group_id, local_name));
        INSERT INTO agent_destinations VALUES ('ag-main', 'researcher', 'agent', 'ag-worker', '2026-01-01');
        CREATE TABLE pending_approvals (approval_id TEXT PRIMARY KEY, action TEXT, status TEXT, created_at TEXT, agent_group_id TEXT, title TEXT, expires_at TEXT, options_json TEXT DEFAULT '[]');
        INSERT INTO pending_approvals VALUES ('ap-1', 'add_mcp_server', 'pending', '2026-12-31T09:00:00Z', 'ag-main', 'Add calendar MCP', '2027-01-01T09:00:00Z', '[]');
        CREATE TABLE pending_questions (question_id TEXT PRIMARY KEY, session_id TEXT, message_out_id TEXT, platform_id TEXT, channel_type TEXT, thread_id TEXT, title TEXT, options_json TEXT, created_at TEXT);
        INSERT INTO pending_questions VALUES ('q-1', 'sess-1', 'msg-1', '123', 'whatsapp', NULL, 'Retitle the release note?', '[{"label":"Keep it","value":"a"},{"label":"Shorter headline","value":"b"}]', '2026-12-31T08:30:00Z');
        CREATE TABLE pending_channel_approvals (messaging_group_id TEXT PRIMARY KEY, agent_group_id TEXT, original_message TEXT, approver_user_id TEXT, created_at TEXT, title TEXT, options_json TEXT);
        INSERT INTO pending_channel_approvals VALUES ('mg-9', 'ag-main', 'Hi! Is this the assistant?', 'u-1', '2026-12-30T12:00:00Z', 'New channel request', '[]');
        CREATE TABLE pending_sender_approvals (id TEXT PRIMARY KEY, messaging_group_id TEXT, agent_group_id TEXT, sender_identity TEXT, sender_name TEXT, original_message TEXT, approver_user_id TEXT, created_at TEXT, title TEXT, options_json TEXT);
        INSERT INTO pending_sender_approvals VALUES ('nsa-1', 'mg-1', 'ag-main', '+31 6 12345678', NULL, 'Can you add me?', 'u-1', '2026-12-29T12:00:00Z', 'New sender request', '[]');
        """
    )
    # Keep the "recently active unknown sender" relative to now so the 24h
    # exposure assertion does not expire when the wall clock passes the stamp.
    recent_seen = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat().replace("+00:00", "Z")
    db.execute(
        "UPDATE unregistered_senders SET last_seen = ? WHERE platform_id = ?",
        (recent_seen, "31645012364@s.whatsapp.net"),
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
        CREATE TABLE messages_out (id TEXT PRIMARY KEY, seq INTEGER, in_reply_to TEXT, timestamp TEXT, kind TEXT, channel_type TEXT, platform_id TEXT, content TEXT);
        CREATE TABLE processing_ack (message_id TEXT PRIMARY KEY, status TEXT, status_changed TEXT);
        CREATE TABLE container_state (id INTEGER PRIMARY KEY, current_tool TEXT, tool_declared_timeout_ms INTEGER, tool_started_at TEXT, updated_at TEXT);
        INSERT INTO container_state VALUES (1, 'Bash', 60000, '2026-12-31T10:00:00Z', '2026-12-31T10:00:00Z');
        """
    )
    odb.commit()
    odb.close()
    (session_dir / ".heartbeat").write_text("")
    (session_dir / "opencode-xdg" / "opencode" / "tool-output").mkdir(parents=True, exist_ok=True)
    (session_dir / "opencode-xdg" / "opencode" / "tool-output" / "tool_demo1").write_text(
        "$ ls -la\n total 24\n drwxr-xr-x agent agent"
    )
    (root / "groups" / "main" / "memory").mkdir(parents=True, exist_ok=True)
    (root / "groups" / "main" / "memory" / "note.md").write_text("# Memory\n- remember this\n")
    (root / "logs" / "groups" / "main").mkdir(parents=True, exist_ok=True)
    (root / "logs" / "groups" / "main" / "container.log").write_text(
        "[09:55:00.000] INFO container started\n[09:55:05.000] INFO tool Bash\n"
    )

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

    # Today's OpenCode-format usage database
    oc_dir = session_dir / "opencode-xdg" / "opencode"
    oc_dir.mkdir(parents=True, exist_ok=True)
    ocdb = sqlite3.connect(oc_dir / "opencode.db")
    ocdb.executescript(
        """
        CREATE TABLE message (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            time_created INTEGER NOT NULL,
            time_updated INTEGER NOT NULL,
            data TEXT NOT NULL
        );
        CREATE TABLE session (id TEXT PRIMARY KEY, title TEXT, time_updated INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);
        """
    )
    now_ms = int(time.time() * 1000)
    oc_payload = json.dumps(
        {
            "id": "oc-msg-1",
            "role": "assistant",
            "providerID": "opencode-go",
            "modelID": "deepseek-v4.1-flash",
            "cost": 0.0123,
            "tokens": {
                "total": 5200,
                "input": 1000,
                "output": 200,
                "reasoning": 0,
                "cache": {"read": 4000, "write": 0},
            },
            "time": {"created": now_ms},
        }
    )
    ocdb.execute(
        "INSERT INTO message VALUES (?, ?, ?, ?, ?)",
        ("oc-msg-1", "ses-1", now_ms, now_ms, oc_payload),
    )
    ocdb.execute("INSERT INTO session VALUES (?, ?, ?)", ("ses-1", "Fix the release workflow", now_ms))
    ocdb.execute(
        "INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)",
        (
            "part-1",
            "oc-msg-1",
            "ses-1",
            now_ms,
            now_ms,
            json.dumps(
                {
                    "type": "tool",
                    "tool": "bash",
                    "state": {"status": "running", "time": {"start": now_ms}},
                }
            ),
        ),
    )
    ocdb.execute(
        "INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)",
        (
            "part-text",
            "oc-msg-1",
            "ses-1",
            now_ms,
            now_ms,
            json.dumps({"type": "text", "text": "Working on the release notes"}),
        ),
    )
    # Older message that must NOT be counted today.
    ocdb.execute(
        "INSERT INTO message VALUES (?, ?, ?, ?, ?)",
        (
            "oc-old",
            "ses-1",
            now_ms - 3 * 86400 * 1000,
            now_ms - 3 * 86400 * 1000,
            json.dumps(
                {
                    "id": "oc-old",
                    "role": "assistant",
                    "providerID": "opencode-go",
                    "modelID": "deepseek-v4.1-flash",
                    "cost": 9.0,
                    "tokens": {"total": 99999, "input": 99999, "output": 0, "cache": {}},
                }
            ),
        ),
    )
    ocdb.commit()
    ocdb.close()

    (root / "logs" / "nanoclaw.log").write_text(
        "[10:00:00.000] INFO NanoClaw started\n[10:00:01.000] ERROR something broke\n"
    )

    # Hygiene files: breaker just tripped, old full backup, error log, upgrade state, versions.
    (root / "data" / "circuit-breaker.json").write_text(
        json.dumps({"attempt": 2, "timestamp": datetime.now(timezone.utc).isoformat()})
    )
    (root / "data" / "upgrade-state.json").write_text(
        json.dumps({"version": "9.9.9", "updatedAt": "2026-07-04T10:15:37.418Z", "via": "setup"})
    )
    (root / "versions.json").write_text(json.dumps({"onecli-gateway": "1.45.0", "onecli-cli": "2.11.0"}))
    backups = root / "data" / "backups"
    backups.mkdir(parents=True, exist_ok=True)
    backup = backups / "nanoclaw-backup-both-full-2026-01-01T00-00-00-000Z.tar.gz.enc"
    backup.write_bytes(b"")
    import os
    old = time.time() - 30 * 86400
    os.utime(backup, (old, old))
    (root / "logs" / "nanoclaw.error.log").write_text("Error: boom\nINFO fine\n")
    (root / "groups" / "main" / "container.json").write_text(
        json.dumps({"provider": "claude", "model": "claude-other-model", "effort": "low", "skills": "all"})
    )

    # ssh-mcp audit log for the main session (today: 1 allow + 1 deny, plus an old one)
    audit_dir = session_dir / "opencode-xdg" / "ssh-mcp"
    audit_dir.mkdir(parents=True, exist_ok=True)
    later = (datetime.now(timezone.utc) + timedelta(seconds=1)).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    audit_lines = [
        {
            "mcpRequestId": 1,
            "profile": "vps",
            "user": "zaph0d",
            "command": "docker logs --tail 60 mcp-todolist",
            "commandClass": "read-only",
            "binary": "docker",
            "decision": "allow",
            "exitCode": 0,
            "durationMs": 120,
            "timestamp": now,
        },
        {
            "mcpRequestId": 2,
            "profile": "vps",
            "user": "zaph0d",
            "command": "curl -H 'Authorization: Bearer abc123' https://example.test",
            "commandClass": "safe",
            "binary": "curl",
            "decision": "deny",
            "exitCode": 1,
            "durationMs": 40,
            "timestamp": later,
        },
        {
            "mcpRequestId": 3,
            "profile": "vps",
            "user": "zaph0d",
            "command": "ls -la",
            "commandClass": "safe",
            "binary": "ls",
            "decision": "allow",
            "exitCode": 0,
            "durationMs": 10,
            "timestamp": "2026-01-01T00:00:00.000Z",
        },
    ]
    (audit_dir / "audit.log").write_text("\n".join(json.dumps(line) for line in audit_lines) + "\n")
    return root
