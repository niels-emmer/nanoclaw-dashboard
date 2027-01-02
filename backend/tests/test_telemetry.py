import json
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path

import pytest

from app.config import Settings
from app.pricing import Pricing
from app.telemetry.mock import MockSource
from app.telemetry.nanoclaw.central import CentralReader, SchemaError
from app.telemetry.nanoclaw.host import HostMetrics
from app.telemetry.nanoclaw.logs import LogTailer, parse_line
from app.telemetry.nanoclaw.opencode_status import OpenCodeStatusReader
from app.telemetry.nanoclaw.source import NanoclawSource, channel_label
from app.util import extract_text, summarize
from app.telemetry.nanoclaw.usage import UsageTracker
from tests.nanoclaw_fixture import make_nanoclaw_fixture


def live_settings(root: Path) -> Settings:
    return Settings(enabled=True, root=str(root), poll_interval_ms=200)


def test_mock_source_snapshot_and_stream():
    source = MockSource(Settings(mock_profile="demo", poll_interval_ms=200))
    snap = source.snapshot()
    assert snap["source"]["mode"] == "mock"
    assert snap["schema_version"] == "1.8.0"
    assert any(a["primary"] for a in snap["agents"])
    assert snap["topology"]["channels"]
    assert snap["usage"]["tokens_today"]["total"] > 0
    assert sum(1 for a in snap["agents"] if a["active"]) == 1
    assert any(a["phase"] == "tool" for a in snap["agents"] if a["active"])
    assert source.config_groups()
    assert source.agent_messages(snap["agents"][0]["id"]) is not None
    assert source.agent_messages("nope") is None
    assert {item["kind"] for item in snap["pending"]} == {"approval", "question", "channel", "sender"}
    pending_alert = next(a for a in snap["alerts"] if a["kind"] == "pending")
    assert pending_alert["title"].startswith("4 decisions waiting")
    assert snap["delivery"]["delivered_today"] == 42
    assert snap["delivery"]["turn_p50_ms"] == 4200.0
    assert snap["agents"][0]["scheduled_pending"] + 2 >= 2


def test_mock_source_runs_concurrent_tasks():
    source = MockSource(Settings(mock_profile="demo", poll_interval_ms=200))
    peak = 0
    snap = source.snapshot()
    for _ in range(30):
        source._advance()
        snap = source.snapshot()
        active = [a for a in snap["agents"] if a["active"]]
        assert 1 <= len(active) <= 3
        for agent in active:
            assert agent["phase"] in ("tool", "thinking", "responding")
            assert agent["task_title"]
            assert agent["task_request"]
        peak = max(peak, len(active))
    assert peak >= 2
    idle = [a for a in snap["agents"] if not a["active"]]
    assert all(a["task_title"] is None for a in idle)
    assert all(a["task_request"] is None for a in idle)


@pytest.mark.asyncio
async def test_mock_source_emits_activity_and_snapshot():
    source = MockSource(Settings(mock_profile="default", poll_interval_ms=200))
    gen = source.stream()
    frame = await anext(gen)
    assert frame["type"] == "activity"
    for _ in range(30):
        frame = await anext(gen)
        if frame["type"] == "snapshot":
            break
    assert frame["type"] == "snapshot"
    await gen.aclose()


def test_live_source_snapshot(tmp_path: Path):
    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    source = NanoclawSource(live_settings(root))
    snap = source.snapshot()
    assert snap["source"] == {"mode": "live", "ok": True, "detail": "reading nanoclaw"}
    assert snap["instance"]["version"] == "9.9.9"
    agents = {a["id"]: a for a in snap["agents"]}
    assert agents["ag-main"]["label"] == "Marvin"
    assert agents["ag-main"]["primary"] is True
    assert agents["ag-main"]["model"] == "opencode-go/deepseek-v4.1-flash"
    assert agents["ag-main"]["active"] is True
    assert agents["ag-main"]["phase"] == "tool"
    assert agents["ag-main"]["current_tool"] == "Bash"
    assert agents["ag-main"]["context_tokens"] == 5200
    assert agents["ag-main"]["tokens_today"]["total"] == 7650
    assert agents["ag-main"]["cost_today_usd"] > 0.012
    assert snap["usage"]["unknown_models"] == []
    assert agents["ag-worker"]["primary"] is False
    channels = {c["id"]: c for c in snap["topology"]["channels"]}
    assert channels["whatsapp"]["count"] == 1
    assert "ag-main" in channels["whatsapp"]["agent_ids"]
    assert {"source": "ag-main", "target": "ag-worker"} in snap["topology"]["edges"]
    kinds = {a["kind"] for a in snap["alerts"]}
    assert "pending" in kinds
    assert "log" in kinds
    pending = {item["kind"]: item for item in snap["pending"]}
    assert set(pending) == {"approval", "question", "channel", "sender"}
    assert pending["question"]["options"] == ["Keep it", "Shorter headline"]
    assert pending["question"]["agent_id"] == "ag-main"
    assert pending["channel"]["source"] == "Telegram"
    assert pending["sender"]["subject"] == "+31 6 12345678"
    assert pending["approval"]["expires_at"] == "2027-01-01T09:00:00Z"
    alert = next(a for a in snap["alerts"] if a["kind"] == "pending")
    assert alert["title"].startswith("4 decisions waiting")
    exposure = snap["exposure"]
    assert exposure["unregistered_total"] == 2
    assert exposure["unregistered_recent_24h"] == 1
    assert exposure["unregistered_messages"] == 537
    assert exposure["open_channels"] == ["telegram"]
    assert exposure["owners"] == 1 and exposure["admins"] == 1 and exposure["users"] == 2
    assert exposure["dm_mappings"] == 1 and exposure["memberships"] == 1
    assert exposure["unregistered"][0]["channel"] == "WhatsApp"
    assert agents["ag-main"]["mcp_servers"] == ["calendar", "weather"]
    assert agents["ag-main"]["mounts"] == [".calendar-mcp"]
    assert agents["ag-main"]["effort"] == "high"
    assert agents["ag-main"]["remote_commands_today"] == 2
    assert agents["ag-main"]["remote_denied_today"] == 1
    assert "Bearer" not in (agents["ag-main"]["last_remote_command"] or "")
    assert "***" in agents["ag-main"]["last_remote_command"]
    channel_by_id = {c["id"]: c for c in snap["topology"]["channels"]}
    assert channel_by_id["telegram"]["open"] is True
    assert channel_by_id["whatsapp"]["open"] is False
    assert channel_by_id["matrix"]["is_group"] is True
    exposure_alerts = {a["id"] for a in snap["alerts"] if a["kind"] == "exposure"}
    assert "open-channel" in exposure_alerts
    assert "unregistered-senders" in exposure_alerts
    assert agents["ag-main"]["config_drift"] is True
    assert snap["instance"]["schema_version"] == 17
    assert snap["instance"]["upgrade_version"] == "9.9.9"
    assert snap["instance"]["onecli_versions"]["onecli-gateway"] == "1.45.0"
    assert snap["system"]["backup_age_days"] >= 29
    assert snap["system"]["error_log_bytes"] > 0
    assert snap["system"]["error_log_recent"] == 1
    assert snap["system"]["breaker_attempt"] == 2
    hygiene_alert_ids = {a["id"] for a in snap["alerts"] if a["kind"] == "hygiene"}
    assert {"backup-stale", "circuit-breaker", "config-drift"} <= hygiene_alert_ids
    assert agents["ag-main"]["task_title"] == "Fix the release workflow"
    assert agents["ag-main"]["task_request"] is None
    assert agents["ag-main"]["task_excerpt"] == "Working on the release notes"
    assert agents["ag-main"]["compacting"] is False
    assert agents["ag-main"]["memory_files"] == 1
    logs = source.agent_logs("ag-main")
    assert logs and any("container started" in line["text"] for line in logs)
    assert source.agent_logs("nope") is None
    output = source.agent_tool_output("ag-main")
    assert output and "$ ls -la" in output["excerpt"]
    assert source.agent_tool_output("ag-worker") is None
    assert source.logs(limit=10)
    assert source.config_file("groups/main/instructions.prepend.md")["name"] == "instructions.prepend.md"
    assert source.config_file("../secret.md") is None


def test_live_source_agent_messages_and_activity(tmp_path: Path):
    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    source = NanoclawSource(live_settings(root))
    assert source.agent_messages("unknown") is None
    assert source.agent_messages("ag-main") == []

    session_dir = root / "data" / "v2-sessions" / "ag-main" / "sess-1"
    conn = sqlite3.connect(session_dir / "inbound.db")
    conn.execute(
        "INSERT INTO messages_in VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("m-1", 1, "chat", datetime.now(timezone.utc).isoformat(), "pending", 0, "whatsapp", "Hello live agent", None),
    )
    conn.commit()
    conn.close()
    time.sleep(0.02)

    import asyncio

    async def run():
        gen = source.stream()
        frames = []
        for _ in range(6):
            frame = await asyncio.wait_for(anext(gen), timeout=3)
            frames.append(frame)
            if frame["type"] == "activity" and frame["event"]["kind"] == "message":
                break
        await gen.aclose()
        return frames

    frames = asyncio.run(run())
    message = next(f for f in frames if f["type"] == "activity" and f["event"]["kind"] == "message")
    assert message["event"]["summary"] == "Hello live agent"
    assert message["event"]["source"] == "WhatsApp"
    assert message["event"]["source_node"] == "channel:whatsapp"
    assert message["event"]["target_node"] == "agent:ag-main"

    msgs = source.agent_messages("ag-main")
    assert any(m["content"] == "Hello live agent" for m in msgs)
    agent = {a["id"]: a for a in source.snapshot()["agents"]}["ag-main"]
    assert agent["task_request"] == "Hello live agent"


def test_live_source_task_request_uses_latest_triggered_row(tmp_path: Path):
    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    session_dir = root / "data" / "v2-sessions" / "ag-main" / "sess-1"
    conn = sqlite3.connect(session_dir / "inbound.db")
    conn.execute("ALTER TABLE messages_in ADD COLUMN trigger INTEGER NOT NULL DEFAULT 1")
    conn.execute(
        "INSERT INTO messages_in (id, seq, kind, timestamp, status, tries, channel_type, content, source_session_id, trigger) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("m-old", 1, "chat", "2027-01-02T10:00:00Z", "completed", 0, "whatsapp", "{\"text\":\"Older request\"}", None, 1),
    )
    conn.execute(
        "INSERT INTO messages_in (id, seq, kind, timestamp, status, tries, channel_type, content, source_session_id, trigger) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            "m-new",
            2,
            "chat",
            "2027-01-02T10:05:00Z",
            "pending",
            0,
            "matrix",
            "{\"text\":\"  Please check the deploy\\n with token=secret123  \"}",
            None,
            1,
        ),
    )
    conn.execute(
        "INSERT INTO messages_in (id, seq, kind, timestamp, status, tries, channel_type, content, source_session_id, trigger) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("m-ctx", 3, "chat", "2027-01-02T10:06:00Z", "pending", 0, "matrix", "accumulated only", None, 0),
    )
    conn.commit()
    conn.close()

    source = NanoclawSource(live_settings(root))
    agent = {a["id"]: a for a in source.snapshot()["agents"]}["ag-main"]
    assert agent["task_request"] == "Please check the deploy with token=***"


def test_schema_guard_rejects_missing_table(tmp_path: Path):
    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    db = sqlite3.connect(root / "data" / "v2.db")
    db.execute("DROP TABLE agent_destinations")
    db.commit()
    db.close()
    with pytest.raises(SchemaError):
        CentralReader(root / "data" / "v2.db")


def test_usage_tracker_backfill_and_append(tmp_path: Path):
    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    pricing = Pricing()
    tracker = UsageTracker(root, pricing)
    usage = tracker.agent_usage("ag-main")
    assert usage["tokens_today"]["input"] == 1100
    assert usage["tokens_today"]["output"] == 250
    assert usage["tokens_today"]["total"] == 7650
    assert usage["context_tokens"] == 5200
    assert usage["context_percent"] == pytest.approx(2.6)

    jsonl = next((root / "data" / "v2-sessions" / "ag-main" / ".claude-shared" / "projects").rglob("*.jsonl"))
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    lines = [
        {
            "type": "assistant",
            "timestamp": now,
            "message": {
                "id": "msg-2",
                "model": "claude-sonnet-4-5",
                "usage": {
                    "input_tokens": 10,
                    "output_tokens": 5,
                    "cache_read_input_tokens": 100,
                    "cache_creation_input_tokens": 0,
                },
            },
        }
    ]
    with jsonl.open("a") as fh:
        for entry in lines:
            fh.write(json.dumps(entry) + "\n")
    tracker.poll()
    usage = tracker.agent_usage("ag-main")
    assert usage["tokens_today"]["input"] == 1110
    assert usage["tokens_today"]["output"] == 255


def test_usage_wrong_day_not_counted(tmp_path: Path):
    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    jsonl = next((root / "data" / "v2-sessions" / "ag-main" / ".claude-shared" / "projects").rglob("*.jsonl"))
    jsonl.write_text(
        json.dumps(
            {
                "type": "assistant",
                "timestamp": "2020-01-01T00:00:00Z",
                "message": {"id": "old", "model": "claude-sonnet-4-5", "usage": {"input_tokens": 999}},
            }
        )
        + "\n"
    )
    tracker = UsageTracker(root, Pricing())
    usage = tracker.agent_usage("ag-main")
    # Only today's OpenCode row counts; the old JSONL message is ignored.
    assert usage["tokens_today"]["total"] == 5200
    assert usage["tokens_today"]["input"] == 1000


def test_log_tailer_and_parser(tmp_path: Path):
    path = tmp_path / "nanoclaw.log"
    path.write_text("[10:00:00.000] INFO one\n[10:00:01.000] ERROR two\n")
    tailer = LogTailer(path)
    assert [line["level"] for line in tailer.tail(10)] == ["INFO", "ERROR"]
    assert tailer.recent_error_count() == 1
    with path.open("a") as fh:
        fh.write("[10:00:02.000] WARN three\n")
    tailer.poll()
    assert len(tailer.tail(10)) == 3
    assert parse_line("\x1b[32mINFO\x1b[0m hi")["level"] == "INFO"


def test_host_metrics_and_channel_label(tmp_path: Path):
    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    sample = HostMetrics(root).sample()
    assert sample["nanoclaw_version"] == "9.9.9"
    assert channel_label("whatsapp") == "WhatsApp"
    assert channel_label("custom_type") == "Custom Type"


def test_extract_text_unwraps_json_envelopes():
    assert extract_text('{"text":"Hello world","sender":"user"}') == "Hello world"
    assert extract_text('{"action":"update_task"}').startswith('{"action"')
    # nanoclaw pending_* envelopes nest the text under content.text
    assert (
        extract_text('{"channelType":"whatsapp","content":{"text":"Hello Niels"}}')
        == "Hello Niels"
    )
    assert summarize('{"channelType":"whatsapp","content":{"text":"Hello  Niels"}}') == "Hello Niels"
    # pending_channel_approvals nests message.content as a JSON *string*
    nested = (
        '{"channelType":"whatsapp","platformId":"44123@s.whatsapp.net",'
        '"message":{"id":"m1","content":"{\\"text\\":\\"Hello Niels. My name is Flo\\"}"}}'
    )
    assert extract_text(nested) == "Hello Niels. My name is Flo"
    assert summarize('{"prompt":"Do the thing"}') == "Do the thing"
    assert summarize("plain  text\nhere") == "plain text here"


def test_opencode_status_reader_tracks_tool_and_emits_events(tmp_path: Path):
    import os

    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    sessions_root = root / "data" / "v2-sessions"
    reader = OpenCodeStatusReader(sessions_root)
    status = reader.status("ag-main")
    assert status["phase"] == "tool"
    assert status["tool"] == "Bash"
    assert status["running_tool"] is True
    # First poll after initialization emits nothing for already-known parts.
    assert reader.poll(emit=True) == []

    ocdb_path = sessions_root / "ag-main" / "sess-1" / "opencode-xdg" / "opencode" / "opencode.db"
    ocdb = sqlite3.connect(ocdb_path)
    now_ms = int(time.time() * 1000)
    ocdb.execute(
        "UPDATE part SET data = ?, time_updated = ? WHERE id = 'part-1'",
        (
            json.dumps(
                {
                    "type": "tool",
                    "tool": "bash",
                    "state": {"status": "completed", "time": {"start": now_ms - 1500, "end": now_ms}},
                }
            ),
            now_ms,
        ),
    )
    ocdb.execute(
        "INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)",
        (
            "part-2",
            "oc-msg-1",
            "ses-1",
            now_ms,
            now_ms,
            json.dumps(
                {
                    "type": "tool",
                    "tool": "read",
                    "state": {"status": "running", "time": {"start": now_ms}},
                }
            ),
        ),
    )
    ocdb.commit()
    ocdb.close()
    future = time.time() + 5
    os.utime(ocdb_path, (future, future))

    events = reader.poll(now_ms=now_ms + 500, emit=True)
    summaries = {event["summary"] for event in events}
    assert "Bash completed" in summaries
    assert "Running Read" in summaries
    status = reader.status("ag-main")
    assert status["phase"] == "tool"
    assert status["tool"] == "Read"


def test_opencode_status_reader_ignores_running_tool_from_older_message(tmp_path: Path):
    import os

    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    sessions_root = root / "data" / "v2-sessions"
    ocdb_path = sessions_root / "ag-main" / "sess-1" / "opencode-xdg" / "opencode" / "opencode.db"
    ocdb = sqlite3.connect(ocdb_path)
    now_ms = int(time.time() * 1000)
    newer_ms = now_ms + 10_000
    ocdb.execute(
        "INSERT INTO message VALUES (?, ?, ?, ?, ?)",
        (
            "oc-msg-2",
            "ses-1",
            newer_ms,
            newer_ms,
            json.dumps(
                {
                    "id": "oc-msg-2",
                    "role": "assistant",
                    "time": {"created": newer_ms, "completed": newer_ms + 15_000},
                }
            ),
        ),
    )
    ocdb.execute(
        "INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)",
        (
            "part-2",
            "oc-msg-2",
            "ses-1",
            newer_ms,
            newer_ms,
            json.dumps({"type": "text", "text": "done"}),
        ),
    )
    ocdb.execute("UPDATE session SET time_updated = ?", (newer_ms + 15_000,))
    ocdb.commit()
    ocdb.close()
    future = time.time() + 5
    os.utime(ocdb_path, (future, future))

    reader = OpenCodeStatusReader(sessions_root)
    status = reader.status("ag-main")
    assert status["running_tool"] is False
    assert status["phase"] is None
    assert status["tool"] is None


def test_opencode_status_reader_ignores_stale_part_on_incremental_poll(tmp_path: Path):
    import os

    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    sessions_root = root / "data" / "v2-sessions"
    ocdb_path = sessions_root / "ag-main" / "sess-1" / "opencode-xdg" / "opencode" / "opencode.db"
    reader = OpenCodeStatusReader(sessions_root)
    assert reader.status("ag-main")["running_tool"] is True

    ocdb = sqlite3.connect(ocdb_path)
    now_ms = int(time.time() * 1000)
    newer_ms = now_ms + 10_000
    ocdb.execute(
        "INSERT INTO message VALUES (?, ?, ?, ?, ?)",
        (
            "oc-msg-2",
            "ses-1",
            newer_ms,
            newer_ms,
            json.dumps(
                {
                    "id": "oc-msg-2",
                    "role": "assistant",
                    "time": {"created": newer_ms, "completed": newer_ms + 15_000},
                }
            ),
        ),
    )
    ocdb.execute(
        "INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)",
        (
            "part-2",
            "oc-msg-2",
            "ses-1",
            newer_ms,
            newer_ms,
            json.dumps({"type": "text", "text": "done"}),
        ),
    )
    ocdb.execute("UPDATE session SET time_updated = ?", (newer_ms + 15_000,))
    ocdb.commit()
    ocdb.close()
    future = time.time() + 5
    os.utime(ocdb_path, (future, future))

    reader.poll(now_ms=newer_ms + 15_000, emit=True)
    status = reader.status("ag-main")
    assert status["running_tool"] is False
    assert status["phase"] is None


def test_opencode_status_reader_tracks_parallel_running_tools_in_latest_message(tmp_path: Path):
    import os

    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    sessions_root = root / "data" / "v2-sessions"
    ocdb_path = sessions_root / "ag-main" / "sess-1" / "opencode-xdg" / "opencode" / "opencode.db"
    ocdb = sqlite3.connect(ocdb_path)
    now_ms = int(time.time() * 1000)
    ocdb.execute(
        "INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)",
        (
            "part-2",
            "oc-msg-1",
            "ses-1",
            now_ms + 1000,
            now_ms + 1000,
            json.dumps(
                {
                    "type": "tool",
                    "tool": "read",
                    "state": {"status": "running", "time": {"start": now_ms + 1000}},
                }
            ),
        ),
    )
    ocdb.commit()
    ocdb.close()
    future = time.time() + 5
    os.utime(ocdb_path, (future, future))

    reader = OpenCodeStatusReader(sessions_root)
    status = reader.status("ag-main")
    assert status["running_tool"] is True
    assert status["tool"] == "Read"


def test_live_source_clears_tool_alert_when_running_part_is_superseded(tmp_path: Path):
    import os

    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    sessions_root = root / "data" / "v2-sessions"
    session_dir = sessions_root / "ag-main" / "sess-1"
    ocdb_path = session_dir / "opencode-xdg" / "opencode" / "opencode.db"
    stale = time.time() - 3600
    os.utime(session_dir / ".heartbeat", (stale, stale))
    now_ms = int(time.time() * 1000)
    old_start = now_ms - 20 * 60 * 1000
    older_ms = now_ms - 10 * 60 * 1000
    newer_ms = now_ms - 5 * 60 * 1000
    ocdb = sqlite3.connect(ocdb_path)
    ocdb.execute(
        "UPDATE message SET time_created = ?, time_updated = ? WHERE id = 'oc-msg-1'",
        (older_ms, older_ms),
    )
    ocdb.execute(
        "UPDATE part SET time_created = ?, time_updated = ?, data = ? WHERE id = 'part-1'",
        (
            older_ms,
            older_ms,
            json.dumps(
                {
                    "type": "tool",
                    "tool": "bash",
                    "state": {"status": "running", "time": {"start": old_start}},
                }
            ),
        ),
    )
    ocdb.execute(
        "INSERT INTO message VALUES (?, ?, ?, ?, ?)",
        (
            "oc-msg-2",
            "ses-1",
            newer_ms,
            newer_ms,
            json.dumps(
                {
                    "id": "oc-msg-2",
                    "role": "assistant",
                    "time": {"created": newer_ms, "completed": newer_ms + 1000},
                }
            ),
        ),
    )
    ocdb.execute(
        "INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)",
        (
            "part-2",
            "oc-msg-2",
            "ses-1",
            newer_ms,
            newer_ms,
            json.dumps({"type": "text", "text": "done"}),
        ),
    )
    ocdb.execute("UPDATE session SET time_updated = ?", (newer_ms + 1000,))
    ocdb.commit()
    ocdb.close()

    source = NanoclawSource(live_settings(root))
    snap = source.snapshot()
    agent = next(a for a in snap["agents"] if a["id"] == "ag-main")
    assert agent["active"] is False
    assert agent["state"] == "idle"
    assert not any(alert["kind"] == "stuck" for alert in snap["alerts"])


def test_opencode_status_reader_marks_thinking_when_turn_is_open(tmp_path: Path):
    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    sessions_root = root / "data" / "v2-sessions"
    ocdb_path = sessions_root / "ag-main" / "sess-1" / "opencode-xdg" / "opencode" / "opencode.db"
    ocdb = sqlite3.connect(ocdb_path)
    now_ms = int(time.time() * 1000)
    ocdb.execute("DELETE FROM part")
    ocdb.execute(
        "INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)",
        (
            "part-3",
            "oc-msg-1",
            "ses-1",
            now_ms,
            now_ms,
            json.dumps({"type": "reasoning", "text": "thinking"}),
        ),
    )
    ocdb.execute("UPDATE session SET time_updated = ?", (now_ms,))
    ocdb.commit()
    ocdb.close()
    reader = OpenCodeStatusReader(sessions_root)
    status = reader.status("ag-main")
    assert status["phase"] == "thinking"
    assert status["running_tool"] is False


def test_delivery_and_schedule_metrics(tmp_path: Path):
    from datetime import timedelta

    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    session_dir = root / "data" / "v2-sessions" / "ag-main" / "sess-1"
    now_dt = datetime.now(timezone.utc).replace(microsecond=0)
    sql_ts = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    iso = now_dt.isoformat().replace("+00:00", "Z")
    future = (now_dt + timedelta(hours=1)).isoformat().replace("+00:00", "Z")

    conn = sqlite3.connect(session_dir / "inbound.db")
    conn.execute("ALTER TABLE messages_in ADD COLUMN process_after TEXT")
    conn.execute("ALTER TABLE messages_in ADD COLUMN recurrence TEXT")
    conn.execute("ALTER TABLE messages_in ADD COLUMN series_id TEXT")
    conn.execute(
        "INSERT INTO messages_in VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("m-in-1", 9001, "task", iso, "pending", 0, "cli", "scheduled wake", None, future, "0 9 * * *", "task-1"),
    )
    conn.execute(
        "INSERT INTO messages_in VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ("m-in-2", 9002, "chat", iso, "completed", 2, "whatsapp", "retried", None, None, None, None),
    )
    conn.execute("INSERT INTO delivered VALUES (?, ?, ?, ?)", ("m-out-1", "p1", "delivered", sql_ts))
    conn.execute("INSERT INTO delivered VALUES (?, ?, ?, ?)", ("m-out-2", "p2", "failed", sql_ts))
    conn.commit()
    conn.close()

    oconn = sqlite3.connect(session_dir / "outbound.db")
    out_ts = (now_dt - timedelta(seconds=2)).strftime("%Y-%m-%d %H:%M:%S")
    oconn.execute(
        "INSERT INTO messages_out VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        ("m-out-1", 9001, None, out_ts, "chat", "whatsapp", "123", "hi"),
    )
    oconn.execute("INSERT INTO processing_ack VALUES (?, ?, ?)", ("m-in-1", "completed", sql_ts))
    oconn.commit()
    oconn.close()

    source = NanoclawSource(live_settings(root))
    snap = source.snapshot()
    delivery = snap["delivery"]
    assert delivery["delivered_today"] == 1
    assert delivery["failed_today"] == 1
    assert delivery["success_percent"] == 50.0
    assert delivery["avg_latency_ms"] is not None and delivery["avg_latency_ms"] >= 0
    assert delivery["turns_today"] == 1
    assert delivery["turn_p50_ms"] is not None and delivery["turn_p50_ms"] >= 0
    assert delivery["scheduled_pending"] == 1
    assert delivery["recurring_tasks"] == 1
    assert delivery["next_wake_at"] is not None
    agent = {a["id"]: a for a in snap["agents"]}["ag-main"]
    assert agent["scheduled_pending"] == 1
    assert agent["recurring_tasks"] == 1
    assert agent["retries"] == 1
    assert agent["next_wake_at"] is not None


def test_opencode_status_excerpt_tracks_live_tool_input_and_reasoning(tmp_path: Path):
    import os

    root = make_nanoclaw_fixture(tmp_path / "nanoclaw")
    sessions_root = root / "data" / "v2-sessions"
    ocdb_path = sessions_root / "ag-main" / "sess-1" / "opencode-xdg" / "opencode" / "opencode.db"
    now_ms = int(time.time() * 1000)

    def read_status(offset_ms: int, db_conn):
        future = time.time() + 5 + offset_ms / 1000
        os.utime(ocdb_path, (future, future))
        return OpenCodeStatusReader(sessions_root).status("ag-main")

    con = sqlite3.connect(ocdb_path)
    con.execute(
        "INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)",
        (
            "part-tool-live",
            "oc-msg-1",
            "ses-1",
            now_ms + 10,
            now_ms + 10,
            json.dumps(
                {
                    "type": "tool",
                    "tool": "bash",
                    "state": {
                        "status": "running",
                        "input": {"command": "docker   stats --no-stream"},
                        "time": {"start": now_ms + 10},
                    },
                }
            ),
        ),
    )
    con.commit()
    con.close()
    status = read_status(0, con)
    assert status["tool"] == "Bash"
    assert status["excerpt"] == "Bash: docker stats --no-stream"

    # A newer user message (the system prompt) must never become the excerpt.
    con = sqlite3.connect(ocdb_path)
    con.execute(
        "INSERT INTO message VALUES (?, ?, ?, ?, ?)",
        (
            "oc-msg-user",
            "ses-1",
            now_ms + 15,
            now_ms + 15,
            json.dumps({"id": "oc-msg-user", "role": "user", "time": {"created": now_ms + 15}}),
        ),
    )
    con.execute(
        "INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)",
        (
            "part-user-prompt",
            "oc-msg-user",
            "ses-1",
            now_ms + 15,
            now_ms + 15,
            json.dumps({"type": "text", "text": "You are Marvin. Your full system prompt."}),
        ),
    )
    con.commit()
    con.close()
    status = read_status(1, con)
    assert status["excerpt"] == "Bash: docker stats --no-stream"

    # Newer assistant reasoning becomes the live excerpt.
    con = sqlite3.connect(ocdb_path)
    con.execute(
        "INSERT INTO message VALUES (?, ?, ?, ?, ?)",
        (
            "oc-msg-2",
            "ses-1",
            now_ms + 20,
            now_ms + 20,
            json.dumps({"id": "oc-msg-2", "role": "assistant", "time": {"created": now_ms + 20}}),
        ),
    )
    con.execute(
        "INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)",
        (
            "part-reason-2",
            "oc-msg-2",
            "ses-1",
            now_ms + 20,
            now_ms + 20,
            json.dumps({"type": "reasoning", "text": "Checking the\n deploy diff now"}),
        ),
    )
    con.commit()
    con.close()
    status = read_status(2, con)
    assert status["phase"] == "thinking"
    assert status["excerpt"] == "Checking the deploy diff now"

    # A newer assistant tool call with a file path supersedes it.
    con = sqlite3.connect(ocdb_path)
    con.execute(
        "INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)",
        (
            "part-read-2",
            "oc-msg-2",
            "ses-1",
            now_ms + 25,
            now_ms + 25,
            json.dumps(
                {
                    "type": "tool",
                    "tool": "read",
                    "state": {"status": "completed", "input": {"filePath": "/tmp/draft.json"}},
                }
            ),
        ),
    )
    con.commit()
    con.close()
    status = read_status(3, con)
    assert status["excerpt"] == "Read: /tmp/draft.json"


def test_tool_input_summary_redacts_secrets_and_skips_bulky_values():
    from app.telemetry.nanoclaw.opencode_status import _tool_input_summary

    redacted = _tool_input_summary({"input": {"command": "curl -H 'Authorization: Bearer s3cr3t' https://x"}})
    assert redacted is not None
    assert "s3cr3t" not in redacted
    assert "***" in redacted
    assert _tool_input_summary({"input": {"filePath": "/tmp/a.json"}}) == "/tmp/a.json"
    assert _tool_input_summary({"input": "plain   string"}) == "plain string"
    assert _tool_input_summary({"input": {"other": "short"}}) == "short"
    assert _tool_input_summary({"input": {"oldString": "x" * 200}}) is None
    assert _tool_input_summary(None) is None
    assert _tool_input_summary({"input": None}) is None
