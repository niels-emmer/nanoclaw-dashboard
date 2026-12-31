"""Incremental token/context usage tracker for Claude-style session JSONL.

NanoClaw writes assistant turns (with `message.usage`) into
`data/v2-sessions/<agent_group_id>/.claude-shared/projects/**/*.jsonl`.
UsageTracker backfills today's totals by reading files backwards from EOF
until local midnight, then follows appended bytes on each poll. It never
re-reads whole files on the hot path and never modifies anything.
"""

from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Dict, Optional, Set, Tuple

from ...pricing import Pricing
from ...util import empty_tokens
from ...util import tokens_total as _sum_tokens  # noqa: F401  (re-exported convenience)

BACKFILL_BLOCK = 64 * 1024
DISCOVER_INTERVAL_S = 10.0


def _local_day_start_epoch() -> float:
    now = datetime.now().astimezone()
    return now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()


def _parse_ts(value: Optional[str]) -> Optional[float]:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


@dataclass
class _FileState:
    agent_id: str = ""
    offset: int = 0
    inode: Optional[int] = None
    leftover: bytes = b""


@dataclass
class _AgentUsage:
    tokens: Dict[str, int] = field(default_factory=lambda: empty_tokens())
    cost: float = 0.0
    cost_complete: bool = True
    context_tokens: Optional[int] = None
    model: Optional[str] = None
    latest_ts: float = 0.0
    activity_count: int = 0
    seen: Set[str] = field(default_factory=set)


class UsageTracker:
    def __init__(self, root: Path, pricing: Pricing) -> None:
        self.root = root
        self.pricing = pricing
        self.sessions_root = root / "data" / "v2-sessions"
        self._files: Dict[str, _FileState] = {}
        self._agents: Dict[str, _AgentUsage] = {}
        self._model_totals: Dict[str, Dict[str, int]] = {}
        self._model_costs: Dict[str, float] = {}
        self._day = time.strftime("%Y-%m-%d")
        self._day_start = _local_day_start_epoch()
        self._last_discover = 0.0
        self._discover()

    # ------------------------------------------------------------------ public

    def poll(self) -> None:
        today = time.strftime("%Y-%m-%d")
        if today != self._day:
            self._start_new_day()
        now = time.monotonic()
        if now - self._last_discover >= DISCOVER_INTERVAL_S:
            self._discover()
        else:
            self._stat_new_files()
        for path, state in list(self._files.items()):
            self._ingest_appended(Path(path), state)

    def agent_usage(self, agent_id: str) -> dict:
        usage = self._agents.get(agent_id)
        if not usage:
            return {
                "tokens_today": empty_tokens(),
                "cost_today_usd": 0.0,
                "context_tokens": None,
                "context_limit": self.pricing.default_context_limit,
                "context_percent": None,
                "model": None,
                "activity_count": 0,
            }
        limit = self.pricing.context_limit(usage.model)
        percent = None
        if usage.context_tokens is not None and limit > 0:
            percent = round(min(100.0, 100.0 * usage.context_tokens / limit), 1)
        return {
            "tokens_today": dict(usage.tokens),
            "cost_today_usd": round(usage.cost, 4) if usage.cost_complete else None,
            "cost_complete": usage.cost_complete,
            "context_tokens": usage.context_tokens,
            "context_limit": limit,
            "context_percent": percent,
            "model": usage.model,
            "activity_count": usage.activity_count,
        }

    def existing_agent_ids(self) -> Set[str]:
        return set(self._agents.keys())

    def summary(self) -> dict:
        totals = empty_tokens()
        cost = 0.0
        complete = True
        peak = None
        for agent_id, usage in self._agents.items():
            for key in ("input", "output", "cache_read", "cache_write"):
                totals[key] += usage.tokens.get(key, 0)
            cost += usage.cost
            complete = complete and usage.cost_complete
            detail = self.agent_usage(agent_id)
            if detail["context_percent"] is not None:
                peak = detail["context_percent"] if peak is None else max(peak, detail["context_percent"])
        totals["total"] = totals["input"] + totals["output"] + totals["cache_read"] + totals["cache_write"]
        breakdown = []
        for model, tokens in sorted(self._model_totals.items(), key=lambda kv: -_k_sum(kv[1])):
            breakdown.append(
                {
                    "model": model,
                    "tokens": dict(tokens),
                    "cost_usd": round(self._model_costs.get(model, 0.0), 4),
                }
            )
        return {
            "tokens_today": totals,
            "cost_today_usd": round(cost, 4),
            "cost_complete": complete,
            "peak_context_percent": peak,
            "unknown_models": sorted(self.pricing.unknown_models),
            "pricing_note": self.pricing.note(),
            "by_model": breakdown,
        }

    # --------------------------------------------------------------- internals

    def _start_new_day(self) -> None:
        self._day = time.strftime("%Y-%m-%d")
        self._day_start = _local_day_start_epoch()
        self._files.clear()
        # keep latest context/model, reset daily counters
        for usage in self._agents.values():
            usage.tokens = empty_tokens()
            usage.cost = 0.0
            usage.cost_complete = True
            usage.activity_count = 0
            usage.seen.clear()
        self._model_totals.clear()
        self._model_costs.clear()
        self._last_discover = 0.0
        self._discover()

    def _iter_jsonl(self):
        if not self.sessions_root.is_dir():
            return
        try:
            agent_dirs = [p for p in self.sessions_root.iterdir() if p.is_dir()]
        except OSError:
            return
        for agent_dir in agent_dirs:
            projects = agent_dir / ".claude-shared" / "projects"
            if not projects.is_dir():
                continue
            for dirpath, _dirnames, filenames in os.walk(projects):
                for name in filenames:
                    if name.endswith(".jsonl"):
                        yield agent_dir.name, Path(dirpath) / name

    def _discover(self) -> None:
        self._last_discover = time.monotonic()
        for agent_id, path in self._iter_jsonl():
            key = str(path)
            if key in self._files:
                continue
            try:
                stat = path.stat()
            except OSError:
                continue
            state = _FileState(agent_id=agent_id, offset=stat.st_size, inode=stat.st_ino)
            self._files[key] = state
            if stat.st_mtime < self._day_start:
                continue  # inactive since before today; keep offset at EOF
            self._backfill_today(agent_id, path, state)

    def _stat_new_files(self) -> None:
        # Cheap discovery of files added during the day is covered by the
        # periodic _discover; nothing to do here.
        return

    def _backfill_today(self, agent_id: str, path: Path, state: _FileState) -> None:
        try:
            size = path.stat().st_size
        except OSError:
            return
        if size <= 0:
            return
        pos = size
        remainder = b""
        stop = False
        try:
            with path.open("rb") as fh:
                while pos > 0 and not stop:
                    read_start = max(0, pos - BACKFILL_BLOCK)
                    fh.seek(read_start)
                    chunk = fh.read(pos - read_start)
                    buf = chunk + remainder
                    parts = buf.split(b"\n")
                    remainder = parts[0]
                    for raw in reversed(parts[1:]):
                        if self._handle_line(agent_id, raw, from_backfill=True):
                            stop = True
                            break
                    pos = read_start
                if not stop and remainder.strip():
                    self._handle_line(agent_id, remainder, from_backfill=True)
        except OSError:
            return

    def _ingest_appended(self, path: Path, state: _FileState) -> None:
        try:
            stat = path.stat()
        except OSError:
            return
        agent_id = state.agent_id
        if state.inode is not None and (stat.st_ino != state.inode or stat.st_size < state.offset):
            state.offset = 0
            state.leftover = b""
            state.inode = stat.st_ino
        if stat.st_size <= state.offset:
            return
        try:
            with path.open("rb") as fh:
                fh.seek(state.offset)
                data = fh.read(stat.st_size - state.offset)
        except OSError:
            return
        state.offset = stat.st_size
        buf = state.leftover + data
        parts = buf.split(b"\n")
        state.leftover = parts[-1]
        for raw in parts[:-1]:
            self._handle_line(agent_id, raw, from_backfill=False)

    def _handle_line(self, agent_id: str, raw: bytes, from_backfill: bool) -> bool:
        """Process one JSONL line. Returns True when backfill can stop (older than today)."""
        if not raw.strip():
            return False
        try:
            entry = json.loads(raw)
        except (json.JSONDecodeError, UnicodeDecodeError):
            return False
        if not isinstance(entry, dict):
            return False
        ts = _parse_ts(entry.get("timestamp"))
        if from_backfill and ts is not None and ts < self._day_start:
            return True
        if entry.get("type") != "assistant":
            return False
        message = entry.get("message")
        if not isinstance(message, dict):
            return False
        usage = message.get("usage")
        if not isinstance(usage, dict):
            return False
        usage_agent = self._agents.setdefault(agent_id, _AgentUsage())
        msg_id = message.get("id") or entry.get("uuid")
        if msg_id:
            key = str(msg_id)
            if key in usage_agent.seen:
                return False
            usage_agent.seen.add(key)
        model = message.get("model") or usage_agent.model
        input_t = int(usage.get("input_tokens") or 0)
        output_t = int(usage.get("output_tokens") or 0)
        cache_read = int(usage.get("cache_read_input_tokens") or 0)
        cache_write = int(usage.get("cache_creation_input_tokens") or 0)
        tokens = {
            "input": input_t,
            "output": output_t,
            "cache_read": cache_read,
            "cache_write": cache_write,
        }
        tokens["total"] = input_t + output_t + cache_read + cache_write

        # Context = prompt tokens currently in the window (input + cache).
        context_tokens = input_t + cache_read + cache_write
        if ts is None or ts >= self._day_start:
            for key in ("input", "output", "cache_read", "cache_write"):
                usage_agent.tokens[key] = usage_agent.tokens.get(key, 0) + tokens[key]
            usage_agent.tokens["total"] = _sum_tokens(usage_agent.tokens)
            usage_agent.activity_count += 1
            model_key = model or "unknown"
            model_totals = self._model_totals.setdefault(model_key, empty_tokens())
            for key in ("input", "output", "cache_read", "cache_write"):
                model_totals[key] = model_totals.get(key, 0) + tokens[key]
            model_totals["total"] = _sum_tokens(model_totals)
            model_cost = self.pricing.cost(model, tokens)
            if model_cost is None:
                usage_agent.cost_complete = False
            else:
                usage_agent.cost += model_cost
                self._model_costs[model_key] = self._model_costs.get(model_key, 0.0) + model_cost

        if ts is not None and ts >= usage_agent.latest_ts:
            usage_agent.latest_ts = ts
            usage_agent.context_tokens = context_tokens
            if model:
                usage_agent.model = model
        elif usage_agent.context_tokens is None:
            usage_agent.context_tokens = context_tokens
            usage_agent.model = model or usage_agent.model
        return False


def _k_sum(tokens: Dict[str, int]) -> int:
    return sum(int(tokens.get(k, 0)) for k in ("input", "output", "cache_read", "cache_write"))
