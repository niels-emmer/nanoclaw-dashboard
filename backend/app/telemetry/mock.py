"""Deterministic mock telemetry source for local development, demos and QA."""

from __future__ import annotations

import asyncio
import random
import time
from collections import deque
from datetime import datetime, timedelta, timezone
from typing import AsyncIterator, Dict, List, Optional
from uuid import uuid4

from ..config import Settings
from ..models import SCHEMA_VERSION, ActivityEvent, activity_frame, snapshot_frame
from ..pricing import Pricing
from ..util import empty_tokens, utc_now_iso
from .base import TelemetrySource
from .nanoclaw.config_files import MOCK_CONFIG_FILES, MOCK_CONFIG_GROUPS

TOOLS = ["Read", "Bash", "Grep", "Edit", "WebSearch", "Write"]
TASKS = [
    ("Summarise the release notes", "Drafting a short summary of the release highlights"),
    ("Add a regression test", "Reproducing the reconnect failure in a test"),
    ("Review the deploy diff", "Checking the migration and rollback path"),
    ("Triage unread messages", "Reading the latest chat requests"),
    ("Refresh the knowledge index", "Rebuilding embeddings for recent notes"),
    ("Plan the backup window", "Checking free space before the next snapshot"),
]
MAX_ACTIVE_AGENTS = 3
CHANNEL_LABELS = {"whatsapp": "WhatsApp", "matrix": "Matrix", "mobile": "Mobile", "cli": "CLI", "tasker": "Tasker"}

PROFILES: Dict[str, Dict] = {
    "default": {
        "primary": "assistant",
        "agents": ["assistant", "researcher", "coder", "editor", "terminal", "plotter"],
        "edges": [
            ("assistant", "researcher"),
            ("assistant", "coder"),
            ("assistant", "editor"),
            ("assistant", "terminal"),
            ("assistant", "plotter"),
            ("coder", "terminal"),
        ],
        "channels": [("cli", 1), ("whatsapp", 2)],
    },
    "demo": {
        "primary": "marvin",
        "agents": ["marvin", "researcher", "coder", "reviewer", "planner", "ops", "writer"],
        "edges": [
            ("marvin", "researcher"),
            ("marvin", "coder"),
            ("marvin", "planner"),
            ("marvin", "writer"),
            ("marvin", "ops"),
            ("coder", "reviewer"),
            ("planner", "ops"),
        ],
        "channels": [("whatsapp", 3), ("matrix", 1), ("mobile", 1), ("cli", 1)],
    },
}

MESSAGES = [
    ("Researcher", "marvin", "Summarize the latest NanoClaw release notes."),
    ("marvin", "Researcher", "Drafting a short summary of the release highlights."),
    ("marvin", "Coder", "Add a regression test for the reconnect path."),
    ("Coder", "Reviewer", "Test added — can you review the diff?"),
    ("Reviewer", "Coder", "Looks good; one nit on the timeout constant."),
    ("Marvin", "Planner", "Break the migration into safe checkpoints."),
    ("Planner", "Ops", "Checkpoint plan ready for the deploy window."),
    ("Writer", "marvin", "Release note draft is ready for review."),
    ("Ops", "Planner", "Health checks pass after the canary."),
    ("Coder", "marvin", "Patch is green and ready to land."),
]


class MockSource(TelemetrySource):
    mode = "mock"

    def __init__(self, settings: Settings) -> None:
        self.profile_name = settings.mock_profile
        self.profile = PROFILES.get(self.profile_name, PROFILES["default"])
        self.poll_interval_s = max(0.2, settings.poll_interval_ms / 1000.0)
        self.pricing = Pricing()
        self._rng = random.Random(7)
        self._started = time.time()
        self._tick = 0
        self._feed: deque[ActivityEvent] = deque(maxlen=60)
        self._logs: deque[dict] = deque(maxlen=200)
        self._messages: Dict[str, List[dict]] = {a: [] for a in self.profile["agents"]}
        primary = self.profile["primary"]
        self._agents: Dict[str, dict] = {}
        for index, agent_id in enumerate(self.profile["agents"]):
            base_tokens = {
                "input": 4200 + index * 1300,
                "output": 900 + index * 280,
                "cache_read": 8000 + index * 2000,
                "cache_write": 0,
                "total": 0,
            }
            base_tokens["total"] = sum(
                base_tokens[k] for k in ("input", "output", "cache_read", "cache_write")
            )
            self._agents[agent_id] = {
                "tokens": base_tokens,
                "cost": round(self.pricing.cost("claude-sonnet-4-5", base_tokens) or 0.0, 4),
                "context_tokens": 12000 + index * 3500,
                "context_limit": 200_000,
                "model": "claude-sonnet-4-5",
                "state": "running" if agent_id == primary else "idle",
                "phase": "tool" if agent_id == primary else None,
                "current_tool": "Read" if agent_id == primary else None,
                "tool_started": time.time() - 3000 if agent_id == primary else None,
                "ticks_left": 4 if agent_id == primary else 0,
                "task_title": TASKS[0][0] if agent_id == primary else None,
                "task_request": "Can you summarise the release notes for the wallboard?" if agent_id == primary else None,
                "task_excerpt": TASKS[0][1] if agent_id == primary else None,
                "activity_count": self._rng.randint(2, 18),
                "last_active": utc_now_iso(),
            }
        self._pending: List[dict] = self._seed_pending()
        self._seed_logs()
        self._seed_messages()
        self._seed_feed()

    # ------------------------------------------------------------------- seeding

    def _seed_pending(self) -> List[dict]:
        """Mock pending decisions (demo profile) using relative timestamps."""
        now = datetime.now(timezone.utc)

        def stamp(minutes: int) -> str:
            return (now + timedelta(minutes=minutes)).isoformat().replace("+00:00", "Z")

        items: List[dict] = [
            {
                "id": "approval-demo",
                "kind": "approval",
                "title": "Add calendar MCP server",
                "detail": "add_mcp_server",
                "agent_id": self.profile["primary"],
                "source": None,
                "subject": None,
                "created_at": stamp(-180),
                "expires_at": stamp(1200),
                "options": [],
            }
        ]
        if self.profile_name == "demo":
            items.extend(
                [
                    {
                        "id": "question-demo",
                        "kind": "question",
                        "title": "Retitle the weekly release note?",
                        "detail": "3 choices",
                        "agent_id": self.profile["primary"],
                        "source": "WhatsApp",
                        "subject": None,
                        "created_at": stamp(-45),
                        "expires_at": None,
                        "options": [
                            "Keep the current title",
                            "Use the shorter headline",
                            "Leave it — standing exception",
                        ],
                    },
                    {
                        "id": "channel-demo",
                        "kind": "channel",
                        "title": "New channel request",
                        "detail": "Hi! Is this the assistant?",
                        "agent_id": "researcher",
                        "source": "WhatsApp",
                        "subject": "Family group",
                        "created_at": stamp(-600),
                        "expires_at": None,
                        "options": [],
                    },
                    {
                        "id": "sender-demo",
                        "kind": "sender",
                        "title": "New sender request",
                        "detail": "Can you add me to the group?",
                        "agent_id": "researcher",
                        "source": "WhatsApp",
                        "subject": "+31 6 12345678",
                        "created_at": stamp(-1500),
                        "expires_at": None,
                        "options": [],
                    },
                ]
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
        parts = [
            f"{counts[kind]} {label}{'s' if counts[kind] != 1 else ''}"
            for kind, label in labels
            if counts.get(kind)
        ]
        return {
            "id": "pending-decisions",
            "kind": "pending",
            "severity": "warning",
            "title": f"{len(pending)} decision{'s' if len(pending) != 1 else ''} waiting on you",
            "detail": " · ".join(parts),
            "agent_id": None,
        }

    def _seed_logs(self) -> None:
        now = datetime.now().strftime("%H:%M:%S")
        lines = [
            (now, "INFO", "NanoClaw host started (mock demo source)"),
            (now, "INFO", "Connected to WhatsApp"),
            (now, "INFO", "Container spawned for marvin"),
            (now, "WARN", "Slow response from provider, retrying once"),
        ]
        for ts, level, text in lines:
            self._logs.append({"timestamp": ts, "level": level, "text": f"[{ts}.000] {level} {text}"})

    def _seed_messages(self) -> None:
        now = datetime.now(timezone.utc)
        for index, (source, target, text) in enumerate(MESSAGES[:8]):
            ts = now.timestamp() - (8 - index) * 45
            stamp = datetime.fromtimestamp(ts, tz=timezone.utc).isoformat().replace("+00:00", "Z")
            agent = target.lower() if target.lower() in self._messages else source.lower()
            if agent in self._messages:
                self._messages[agent].append(
                    {
                        "id": f"mock-msg-{index}",
                        "timestamp": stamp,
                        "direction": "in" if target.lower() == agent else "out",
                        "source": source,
                        "target": target,
                        "content": text,
                    }
                )

    def _seed_feed(self) -> None:
        now = datetime.now(timezone.utc).timestamp()
        for index, (source, target, text) in enumerate(reversed(MESSAGES[:8])):
            ts = datetime.fromtimestamp(now - index * 35, tz=timezone.utc).isoformat().replace("+00:00", "Z")
            kind = "message" if target.lower() != "marvin" or source.lower() in ("whatsapp",) else "response"
            event = ActivityEvent(
                id=f"seed-{index}",
                timestamp=ts,
                kind=kind,
                source=source,
                target=target,
                summary=text,
                direction="out" if source.lower() != "whatsapp" else "in",
                agent_id=target.lower() if target.lower() in self._agents else None,
                source_node=self._node_for(source),
                target_node=self._node_for(target),
            )
            self._feed.appendleft(event)

    # --------------------------------------------------------------------- ticks

    def _label(self, agent_id: str) -> str:
        return agent_id.capitalize()

    def _node_for(self, name: str) -> Optional[str]:
        key = name.strip().lower()
        if key in self._agents:
            return f"agent:{key}"
        for ctype, _count in self.profile["channels"]:
            label = CHANNEL_LABELS.get(ctype, ctype).lower()
            if key in (ctype.lower(), label):
                return f"channel:{ctype}"
        return None

    def _start(self, agent_id: str, now: float) -> None:
        state = self._agents[agent_id]
        index = self.profile["agents"].index(agent_id)
        title, excerpt = TASKS[(self._tick + index) % len(TASKS)]
        state.update(
            state="running",
            phase="tool",
            current_tool=TOOLS[(self._tick + index) % len(TOOLS)],
            tool_started=now,
            ticks_left=self._rng.randint(3, 6),
            task_title=title,
            task_request=f"Please {title[:1].lower()}{title[1:]}",
            task_excerpt=excerpt,
        )

    def _finish(self, agent_id: str) -> None:
        self._agents[agent_id].update(
            state="idle",
            phase=None,
            current_tool=None,
            tool_started=None,
            ticks_left=0,
            task_title=None,
            task_request=None,
            task_excerpt=None,
        )

    def _advance(self) -> List[ActivityEvent]:
        self._tick += 1
        events: List[ActivityEvent] = []
        now = time.time()
        agents = self.profile["agents"]
        max_active = min(MAX_ACTIVE_AGENTS, max(1, len(agents) - 2))

        for aid, state in self._agents.items():
            if state["state"] != "running":
                continue
            state["ticks_left"] = int(state.get("ticks_left") or 0) - 1
            if state["ticks_left"] <= 0:
                self._finish(aid)
                continue
            roll = self._rng.random()
            if roll < 0.4:
                tool = self._rng.choice(TOOLS)
                if tool != state.get("current_tool") or state.get("phase") != "tool":
                    state["current_tool"] = tool
                    state["tool_started"] = now
                state["phase"] = "tool"
            elif roll < 0.5:
                state["phase"] = self._rng.choice(["thinking", "responding"])
                state["current_tool"] = None
                state["tool_started"] = None
            elif state.get("phase") != "tool" or not state.get("current_tool"):
                state["phase"] = "tool"
                state["current_tool"] = self._rng.choice(TOOLS)
                state["tool_started"] = now

        running = [aid for aid, state in self._agents.items() if state["state"] == "running"]
        # Stagger starts so the queue fills and drains while the demo runs.
        if len(running) < max_active and (self._tick % 2 == 0 or not running):
            idle = [aid for aid in agents if self._agents[aid]["state"] != "running"]
            if idle:
                self._start(idle[self._tick % len(idle)], now)
        running = [aid for aid, state in self._agents.items() if state["state"] == "running"]
        if not running:
            return events

        tool_agents = [aid for aid in running if self._agents[aid].get("phase") == "tool"]
        active_id = (tool_agents or running)[self._tick % len(tool_agents or running)]
        state = self._agents[active_id]
        tool = state.get("current_tool")
        state["last_active"] = utc_now_iso()
        state["activity_count"] += 1
        in_tokens = self._rng.randint(40, 240)
        out_tokens = self._rng.randint(20, 60)
        read_tokens = self._rng.randint(100, 600)
        delta = {
            "input": in_tokens,
            "output": out_tokens,
            "cache_read": read_tokens,
            "cache_write": 0,
        }
        for key, value in delta.items():
            state["tokens"][key] += value
        state["tokens"]["total"] = sum(state["tokens"][k] for k in ("input", "output", "cache_read", "cache_write"))
        cost = self.pricing.cost(state["model"], delta)
        state["cost"] += cost or 0.0
        state["context_tokens"] = min(state["context_limit"], state["context_tokens"] + in_tokens + read_tokens)
        if state["context_tokens"] > state["context_limit"] * 0.8:
            # Simulate a fresh session/compaction so the long-running demo stays realistic.
            state["context_tokens"] = 22_000 + self._rng.randint(0, 30_000)

        tool_event = ActivityEvent(
            id=str(uuid4()),
            timestamp=utc_now_iso(),
            kind="tool",
            source=self._label(active_id),
            target="tool",
            summary=f"Running {tool}" if tool else f"{state['phase'].capitalize()}…",
            status="running",
            agent_id=active_id,
            source_node=f"agent:{active_id}",
            target_node="tool",
            tool=tool,
        )
        events.append(tool_event)
        if self._tick % 2 == 0:
            source, target, text = MESSAGES[self._tick % len(MESSAGES)]
            kind = "response" if target.lower() == "marvin" and source.lower() != "whatsapp" else "message"
            event = ActivityEvent(
                id=str(uuid4()),
                timestamp=utc_now_iso(),
                kind=kind,
                source=source,
                target=target,
                summary=text,
                direction="out" if kind == "response" else "in",
                agent_id=active_id,
                source_node=self._node_for(source),
                target_node=self._node_for(target),
            )
            events.append(event)
            self._messages.setdefault(active_id, []).append(
                {
                    "id": event.id,
                    "timestamp": event.timestamp,
                    "direction": "in",
                    "source": source,
                    "target": target,
                    "content": text,
                }
            )
        if self._tick % 12 == 0:
            line = {"timestamp": time.strftime("%H:%M:%S"), "level": "INFO", "text": f"[{time.strftime('%H:%M:%S')}.000] INFO heartbeat ok"}
            self._logs.append(line)
        return events

    def _cost_per_agent(self, usage_tokens: dict, model: str) -> float:
        return self.pricing.cost(model, usage_tokens) or 0.0

    def snapshot(self) -> dict:
        now = time.time()
        primary = self.profile["primary"]
        agents = []
        totals = empty_tokens()
        total_cost = 0.0
        peak = None
        for agent_id, state in self._agents.items():
            pct = round(min(100.0, 100.0 * state["context_tokens"] / state["context_limit"]), 1)
            peak = pct if peak is None else max(peak, pct)
            tokens = dict(state["tokens"])
            for key in ("input", "output", "cache_read", "cache_write"):
                totals[key] += tokens[key]
            total_cost += state["cost"]
            active = state["state"] == "running"
            phase = state.get("phase") if active else None
            current_tool = state.get("current_tool") if phase == "tool" else None
            elapsed = None
            if current_tool and state.get("tool_started"):
                elapsed = int((now - state["tool_started"]) * 1000)
            agents.append(
                {
                    "id": agent_id,
                    "label": self._label(agent_id),
                    "folder": agent_id,
                    "provider": "mock",
                    "model": state["model"],
                    "state": state["state"],
                    "active": active,
                    "phase": phase,
                    "liveness": "alive" if active else "unknown",
                    "container_status": "running" if state["state"] == "running" else "stopped",
                    "heartbeat_age_ms": 4000 if agent_id == primary else None,
                    "current_tool": current_tool,
                    "tool_elapsed_ms": elapsed,
                    "context_tokens": state["context_tokens"],
                    "context_limit": state["context_limit"],
                    "context_percent": pct,
                    "tokens_today": tokens,
                    "cost_today_usd": round(state["cost"], 4),
                    "activity_count": state["activity_count"],
                    "last_active": state["last_active"],
                    "session_id": f"mock-session-{agent_id}",
                    "skills": ["agent-infra", "memory"],
                    "primary": agent_id == primary,
                    "effort": "high" if agent_id == primary else "low",
                    "mcp_servers": ["atlas", "claimd", "weather"] if agent_id == primary else [],
                    "mounts": ["projects"] if agent_id == primary else [],
                    "remote_commands_today": 3 if agent_id == primary else 0,
                    "remote_denied_today": 0,
                    "last_remote_command": "docker logs --tail 60 mcp-todolist" if agent_id == primary else None,
                    "last_remote_command_at": utc_now_iso() if agent_id == primary else None,
                    "task_title": state.get("task_title"),
                    "task_request": state.get("task_request"),
                    "task_excerpt": state.get("task_excerpt"),
                    "compacting": False,
                    "scheduled_pending": 2 if agent_id == primary else 0,
                    "next_wake_at": (datetime.now(timezone.utc) + timedelta(minutes=35)).isoformat().replace("+00:00", "Z") if agent_id == primary else None,
                    "recurring_tasks": 3 if agent_id == primary else 0,
                    "retries": 0,
                    "config_drift": False,
                }
            )
        totals["total"] = sum(totals[k] for k in ("input", "output", "cache_read", "cache_write"))
        channels = []
        for ctype, count in self.profile["channels"]:
            is_open = self.profile_name == "demo" and ctype == "whatsapp"
            channels.append(
                {
                    "id": ctype,
                    "label": CHANNEL_LABELS.get(ctype, ctype.title()),
                    "count": count,
                    "agent_ids": [primary],
                    "active_agents": 1 if self._agents[primary]["state"] == "running" else 0,
                    "policy": "public" if is_open else "request_approval",
                    "open": is_open,
                    "is_group": ctype in ("whatsapp", "matrix"),
                    "instance": ctype,
                }
            )
        edges = [{"source": s, "target": t} for s, t in self.profile["edges"]]
        alerts = []
        pending_alert = self._pending_alert(self._pending)
        if pending_alert:
            alerts.append(pending_alert)
        exposure = {
            "unregistered_total": 0,
            "unregistered_recent_24h": 0,
            "unregistered_messages": 0,
            "unregistered": [],
            "open_channels": [],
            "owners": 1 if self.profile_name == "demo" else 0,
            "admins": 0,
            "users": 3 if self.profile_name == "demo" else 0,
            "dm_mappings": 1 if self.profile_name == "demo" else 0,
            "memberships": 2 if self.profile_name == "demo" else 0,
        }
        if self.profile_name == "demo":
            stamp = datetime.now(timezone.utc)
            exposure.update(
                {
                    "unregistered_total": 2,
                    "unregistered_recent_24h": 1,
                    "unregistered_messages": 14,
                    "open_channels": ["whatsapp"],
                    "unregistered": [
                        {
                            "channel": "WhatsApp",
                            "subject": "+31 6 12345678",
                            "reason": "no_agent_wired",
                            "messages": 9,
                            "first_seen": (stamp - timedelta(days=6)).isoformat().replace("+00:00", "Z"),
                            "last_seen": (stamp - timedelta(hours=2)).isoformat().replace("+00:00", "Z"),
                        },
                        {
                            "channel": "WhatsApp",
                            "subject": "+31 6 87654321",
                            "reason": "no_agent_engaged",
                            "messages": 5,
                            "first_seen": (stamp - timedelta(days=12)).isoformat().replace("+00:00", "Z"),
                            "last_seen": (stamp - timedelta(days=3)).isoformat().replace("+00:00", "Z"),
                        },
                    ],
                }
            )
            alerts.append(
                {
                    "id": "unregistered-senders",
                    "kind": "exposure",
                    "severity": "warning",
                    "title": "1 unknown sender messaged in the last 24h",
                    "detail": "2 total · 14 messages",
                    "agent_id": None,
                }
            )
        for agent in agents:
            if agent["context_percent"] and agent["context_percent"] >= 85:
                alerts.append(
                    {
                        "id": f"context-{agent['id']}",
                        "kind": "context",
                        "severity": "warning",
                        "title": f"{agent['label']} context at {agent['context_percent']:.0f}%",
                        "detail": "Context window is filling up",
                        "agent_id": agent["id"],
                    }
                )
        running = sum(1 for a in agents if a["state"] == "running")
        return {
            "schema_version": SCHEMA_VERSION,
            "generated_at": utc_now_iso(),
            "source": {
                "mode": "mock",
                "ok": True,
                "detail": f"mock profile: {self.profile_name} (not live data)",
            },
            "instance": {
                "name": "NanoClaw (demo)",
                "version": "mock-1.0.0",
                "hostname": "demo-host",
                "platform": "mock",
                "upgrade_version": "mock-1.0.0",
                "upgrade_at": "2026-12-01T00:00:00Z",
                "schema_version": 17,
                "onecli_versions": {"onecli-gateway": "1.45.0", "onecli-cli": "2.11.0"},
            },
            "agents": agents,
            "topology": {"channels": channels, "edges": edges},
            "usage": {
                "tokens_today": totals,
                "cost_today_usd": round(total_cost, 4),
                "cost_complete": True,
                "peak_context_percent": peak,
                "unknown_models": [],
                "pricing_note": self.pricing.note(),
                "by_model": [
                    {
                        "model": "claude-sonnet-4-5",
                        "tokens": totals,
                        "cost_usd": round(total_cost, 4),
                    }
                ],
            },
            "pending": list(self._pending),
            "delivery": {
                "delivered_today": 42,
                "failed_today": 1,
                "success_percent": 97.7,
                "avg_latency_ms": 820.0,
                "turns_today": 18,
                "turn_p50_ms": 4200.0,
                "turn_p95_ms": 19000.0,
                "scheduled_pending": 2,
                "recurring_tasks": 3,
                "next_wake_at": (datetime.now(timezone.utc) + timedelta(minutes=35)).isoformat().replace("+00:00", "Z"),
            },
            "exposure": exposure,
            "system": {
                "hostname": "demo-host",
                "nanoclaw_version": "mock-1.0.0",
                "cpu_percent": round(18 + 10 * abs((self._tick % 10) - 5) / 5, 1),
                "memory_used_mb": 3200 + (self._tick % 7) * 40,
                "memory_total_mb": 16384,
                "disk_used_gb": 112.4,
                "disk_total_gb": 512.0,
                "active_sessions": running,
                "total_sessions": len(agents),
                "uptime_seconds": round(now - self._started),
                "circuit_breaker_at": None,
                "breaker_attempt": None,
                "backup_at": "2026-12-20T01:00:00Z",
                "backup_age_days": 13.4,
                "error_log_bytes": 4096,
                "error_log_recent": 0,
            },
            "alerts": alerts,
        }

    async def stream(self) -> AsyncIterator[dict]:
        for event in list(self._feed):
            yield activity_frame(event)
        while True:
            events = self._advance()
            for event in events:
                self._feed.appendleft(event)
                yield activity_frame(event)
            yield snapshot_frame(self.snapshot())
            await asyncio.sleep(self.poll_interval_s)

    def logs(self, limit: int = 200, level: Optional[str] = None) -> List[dict]:
        items = list(self._logs)
        if level:
            wanted = {part.strip().upper() for part in level.split(",") if part.strip()}
            items = [entry for entry in items if entry["level"].upper() in wanted]
        return items[-limit:]

    def agent_messages(self, agent_id: str, limit: int = 50) -> Optional[List[dict]]:
        if agent_id not in self._agents:
            return None
        return list(self._messages.get(agent_id, []))[-limit:]

    def agent_logs(self, agent_id: str, limit: int = 200) -> Optional[List[dict]]:
        if agent_id not in self._agents:
            return None
        label = self._label(agent_id)
        lines = [
            {"timestamp": "09:55:00", "level": "INFO", "text": f"[container:{label}] started"},
            {"timestamp": "09:55:02", "level": "INFO", "text": f"[container:{label}] turn started"},
            {"timestamp": "09:55:05", "level": "INFO", "text": f"[container:{label}] tool Bash"},
            {"timestamp": "09:55:09", "level": "INFO", "text": f"[container:{label}] turn completed"},
        ]
        return lines[-limit:]

    def agent_tool_output(self, agent_id: str) -> Optional[dict]:
        if agent_id not in self._agents:
            return None
        return {
            "name": "tool_demo-001",
            "timestamp": utc_now_iso(),
            "excerpt": "$ ls -la\n total 24\n drwxr-xr-x agent agent",
        }

    def config_groups(self) -> List[dict]:
        return MOCK_CONFIG_GROUPS

    def config_file(self, path: str) -> Optional[dict]:
        content = MOCK_CONFIG_FILES.get(path)
        if content is None:
            return None
        return {"path": path, "name": path.rsplit("/", 1)[-1], "content": content}
