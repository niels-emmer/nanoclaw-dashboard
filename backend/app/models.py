"""Canonical dashboard protocol models (schema 1.8.0).

The wire contract: WS sends `snapshot` + `activity` frames, REST GETs serve
on-demand detail. frontend/src/lib/types.ts mirrors these models.
"""

from __future__ import annotations

from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field

SCHEMA_VERSION = "1.8.0"

AgentState = Literal["running", "idle", "error", "spinning_up", "unknown"]
Liveness = Literal["alive", "stale", "unknown"]
ActivityKind = Literal[
    "message", "response", "tool", "delivery", "approval", "question", "error", "system"
]
PendingKind = Literal["approval", "question", "channel", "sender"]
SourceMode = Literal["live", "mock", "unavailable"]


class TokenTotals(BaseModel):
    input: int = 0
    output: int = 0
    cache_read: int = 0
    cache_write: int = 0
    total: int = 0


class AgentSnapshot(BaseModel):
    id: str
    label: str
    folder: Optional[str] = None
    provider: Optional[str] = None
    model: Optional[str] = None
    state: AgentState = "idle"
    active: bool = False
    phase: Optional[Literal["tool", "thinking", "responding"]] = None
    liveness: Liveness = "unknown"
    container_status: Optional[str] = None
    heartbeat_age_ms: Optional[int] = None
    current_tool: Optional[str] = None
    tool_elapsed_ms: Optional[int] = None
    context_tokens: Optional[int] = None
    context_limit: int = 200_000
    context_percent: Optional[float] = None
    tokens_today: TokenTotals = Field(default_factory=TokenTotals)
    cost_today_usd: Optional[float] = None
    activity_count: int = 0
    last_active: Optional[str] = None
    session_id: Optional[str] = None
    skills: List[str] = Field(default_factory=list)
    primary: bool = False
    effort: Optional[str] = None
    mcp_servers: List[str] = Field(default_factory=list)
    mounts: List[str] = Field(default_factory=list)
    remote_commands_today: int = 0
    remote_denied_today: int = 0
    last_remote_command: Optional[str] = None
    last_remote_command_at: Optional[str] = None
    task_title: Optional[str] = None
    task_request: Optional[str] = None
    task_excerpt: Optional[str] = None
    compacting: bool = False
    memory_files: int = 0
    memory_updated_at: Optional[str] = None
    scheduled_pending: int = 0
    next_wake_at: Optional[str] = None
    recurring_tasks: int = 0
    retries: int = 0
    config_drift: bool = False


class ChannelBucket(BaseModel):
    id: str
    label: str
    count: int
    agent_ids: List[str] = Field(default_factory=list)
    active_agents: int = 0
    policy: Optional[str] = None
    open: bool = False
    is_group: bool = False
    instance: Optional[str] = None


class TopologyEdge(BaseModel):
    source: str
    target: str


class Topology(BaseModel):
    channels: List[ChannelBucket] = Field(default_factory=list)
    edges: List[TopologyEdge] = Field(default_factory=list)


class Alert(BaseModel):
    id: str
    kind: str
    severity: Literal["warning", "error"]
    title: str
    detail: str = ""
    agent_id: Optional[str] = None


class UnregisteredSender(BaseModel):
    channel: str
    subject: Optional[str] = None
    reason: str = ""
    messages: int = 0
    first_seen: Optional[str] = None
    last_seen: Optional[str] = None


class ExposureSummary(BaseModel):
    unregistered_total: int = 0
    unregistered_recent_24h: int = 0
    unregistered_messages: int = 0
    unregistered: List[UnregisteredSender] = Field(default_factory=list)
    open_channels: List[str] = Field(default_factory=list)
    owners: int = 0
    admins: int = 0
    users: int = 0
    dm_mappings: int = 0
    memberships: int = 0


class PendingDecision(BaseModel):
    """Something a human must act on: approval, question, new channel or new sender."""

    id: str
    kind: PendingKind
    title: str
    detail: str = ""
    agent_id: Optional[str] = None
    source: Optional[str] = None
    subject: Optional[str] = None
    created_at: Optional[str] = None
    expires_at: Optional[str] = None
    options: List[str] = Field(default_factory=list)


class DeliverySummary(BaseModel):
    delivered_today: int = 0
    failed_today: int = 0
    success_percent: Optional[float] = None
    avg_latency_ms: Optional[float] = None
    turns_today: int = 0
    turn_p50_ms: Optional[float] = None
    turn_p95_ms: Optional[float] = None
    scheduled_pending: int = 0
    recurring_tasks: int = 0
    next_wake_at: Optional[str] = None


class SourceStatus(BaseModel):
    mode: SourceMode
    ok: bool = True
    detail: str = ""


class InstanceInfo(BaseModel):
    name: str = "NanoClaw"
    version: Optional[str] = None
    hostname: Optional[str] = None
    platform: Optional[str] = None
    upgrade_version: Optional[str] = None
    upgrade_at: Optional[str] = None
    schema_version: Optional[int] = None
    onecli_versions: Dict[str, str] = Field(default_factory=dict)


class SystemHealth(BaseModel):
    hostname: Optional[str] = None
    nanoclaw_version: Optional[str] = None
    cpu_percent: Optional[float] = None
    memory_used_mb: Optional[float] = None
    memory_total_mb: Optional[float] = None
    disk_used_gb: Optional[float] = None
    disk_total_gb: Optional[float] = None
    active_sessions: int = 0
    total_sessions: int = 0
    uptime_seconds: Optional[float] = None
    circuit_breaker_at: Optional[str] = None
    breaker_attempt: Optional[int] = None
    backup_at: Optional[str] = None
    backup_age_days: Optional[float] = None
    error_log_bytes: int = 0
    error_log_recent: int = 0


class UsageSummary(BaseModel):
    tokens_today: TokenTotals = Field(default_factory=TokenTotals)
    cost_today_usd: float = 0.0
    cost_complete: bool = True
    peak_context_percent: Optional[float] = None
    unknown_models: List[str] = Field(default_factory=list)
    pricing_note: str = ""


class DashboardSnapshot(BaseModel):
    schema_version: str = SCHEMA_VERSION
    generated_at: str
    source: SourceStatus
    instance: InstanceInfo = Field(default_factory=InstanceInfo)
    agents: List[AgentSnapshot] = Field(default_factory=list)
    topology: Topology = Field(default_factory=Topology)
    usage: UsageSummary = Field(default_factory=UsageSummary)
    system: SystemHealth = Field(default_factory=SystemHealth)
    alerts: List[Alert] = Field(default_factory=list)
    pending: List[PendingDecision] = Field(default_factory=list)
    exposure: ExposureSummary = Field(default_factory=ExposureSummary)
    delivery: DeliverySummary = Field(default_factory=DeliverySummary)


class ActivityEvent(BaseModel):
    id: str
    timestamp: str
    kind: ActivityKind
    source: str
    target: str
    summary: str
    direction: Literal["in", "out"] = "in"
    status: str = "info"
    agent_id: Optional[str] = None
    source_node: Optional[str] = None
    target_node: Optional[str] = None
    tool: Optional[str] = None
    duration_ms: Optional[int] = None
    attachments: int = 0


class LogLine(BaseModel):
    timestamp: Optional[str] = None
    level: str = "INFO"
    text: str


class AgentMessage(BaseModel):
    id: str
    timestamp: Optional[str] = None
    direction: Literal["in", "out"]
    source: str
    target: str
    content: str
    status: Optional[str] = None


def _dump(value) -> dict:
    return value.model_dump() if hasattr(value, "model_dump") else value


def snapshot_frame(snapshot) -> dict:
    return {"type": "snapshot", "schema_version": SCHEMA_VERSION, "data": _dump(snapshot)}


def activity_frame(event) -> dict:
    return {"type": "activity", "schema_version": SCHEMA_VERSION, "event": _dump(event)}
