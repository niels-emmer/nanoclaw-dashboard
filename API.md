# Nanoclaw Dashboard Backend API

> Machine-readable description for agent integration. Keep this file current — agents read it instead of probing the service.

Base URL: `http://localhost:8000` (Docker: `${BACKEND_PORT:-8000}`)
Auth: none. Trusted-LAN / VPN deployment only. Telemetry is **read-only** (GET + WebSocket); the single write route is `PATCH /api/ui-state`, which stores the dashboard's own UI preferences (aliases, theme, dismissed notices) in a dashboard-owned JSON file — never NanoClaw data.
Schema version: `1.8.0`

## OpenAPI spec

- Spec: `GET /openapi.json`
- Docs UI: `GET /docs`
- ReDoc: `GET /redoc`

FastAPI omits WebSocket routes from its generated schema, so the app's
`openapi()` override adds `/ws/events` as a `get` operation with a `101`
response. This file is the source of truth for the WebSocket protocol.

## Security model

- **Read-only telemetry**: there are no POST/PUT/DELETE routes and the only
  PATCH route is `/api/ui-state` (dashboard UI preferences only, origin-checked,
  `application/json` required, bounded size, written atomically to
  `NANOCLAW_STATE_FILE`; returns 503 when unset/unwritable). The NanoClaw mount
  is never written. Backup and restore moved to the host-side CLI
  (`docs/BACKUP.md`), not HTTP.
- **Origin validation** on every `/api/*` route and `/ws/events`:
  - Requests without an `Origin` header (curl, scripts, health probes) are allowed.
  - Browser origins are allowed only when the hostname is loopback, a private IP,
    a link-local address, a single-label LAN hostname, or `*.local`.
  - `NANOCLAW_ALLOWED_ORIGINS` (comma-separated) replaces the LAN default with an explicit allowlist.
  - Public hostnames are rejected even when `Origin` matches `Host`, which blocks DNS-rebinding pages.
  - Rejected WebSocket connections are accepted and closed with code **4003** (HTTP gets 403).
- **Max clients**: `NANOCLAW_MAX_CLIENTS` (default 50); excess sockets close with 4003.
- **No secrets** live in the frontend bundle. `NANOCLAW_BACKUP_TOKEN` / `VITE_BACKUP_TOKEN` no longer exist.

`delivered`/`failed` counts and turn latency are computed for local-today rows only; naive SQLite timestamps are read as UTC (nanoclaw convention), while `messages_in.timestamp` is ISO-Z.

## Endpoints

### GET /health

Returns `{ "status": "ok" | "degraded", "source": "live" | "mock" | "unavailable", "schema_version": "1.8.0" }`.
`degraded` means `NANOCLAW_ENABLED=true` but the nanoclaw source could not be opened; it never silently falls back to mock data.

### GET /api/state

Returns the current `DashboardSnapshot` (same shape as the WS `snapshot` frame's `data`).
Origin-checked.

### WS /ws/events

Dashboard stream. On connect:
1. the latest `snapshot` frame (if one is ready; waits up to 2 s),
2. buffered recent `activity` frames (oldest first, up to `NANOCLAW_EVENT_BUFFER_SIZE`, default 100),
3. then live frames as they occur.

Clients are read-only; inbound frames are ignored.

**Frames**

```json
{ "type": "snapshot", "schema_version": "1.8.0", "data": { "...": "DashboardSnapshot" } }
```

```json
{ "type": "activity", "schema_version": "1.8.0", "event": {
  "id": "uuid",
  "timestamp": "2026-12-31T10:00:00Z",
  "kind": "message | response | tool | delivery | approval | question | error | system",
  "source": "WhatsApp",
  "target": "Marvin",
  "summary": "…",
  "direction": "in | out",
  "status": "info | running | completed | pending | failed",
  "agent_id": "ag-… | null",
  "source_node": "channel:whatsapp | agent:ag-… | null",
  "target_node": "agent:ag-… | channel:matrix | tool | null",
  "tool": "Bash | null",
  "duration_ms": null,
  "attachments": 0
} }
```

`snapshot` is emitted once per poll (~1 s) with the full current state; `activity` frames are emitted immediately per event. OpenCode turns also emit `tool` activity frames when a tool part starts/finishes (from the live OpenCode session database).
`source_node` / `target_node` identify the exact routing-flow endpoints for an event (`channel:<type>`, `agent:<group id>`, or a non-edge target such as `tool`, `admin`, `delivery`, `processing`); the frontend highlights only the edge connecting those two nodes.

**DashboardSnapshot**

| Field | Description |
|---|---|
| `schema_version` | `"1.8.0"` |
| `generated_at` | Server UTC ISO timestamp |
| `source` | `{ mode: "live" \| "mock" \| "unavailable", ok: boolean, detail: string }` |
| `instance` | `{ name, version, hostname, platform, upgrade_version, upgrade_at, schema_version, onecli_versions{name: version} }` — `version` from package.json, `upgrade_version` from `data/upgrade-state.json`, `schema_version` from `v2.db.schema_version` |
| `agents[]` | Per-agent: `id, label, folder, provider, model, state, active, phase, liveness, container_status, heartbeat_age_ms, current_tool, tool_elapsed_ms, context_tokens, context_limit, context_percent, tokens_today{input,output,cache_read,cache_write,total}, cost_today_usd, activity_count, last_active, session_id, skills[], primary, effort, mcp_servers[], mounts[], remote_commands_today, remote_denied_today, last_remote_command, last_remote_command_at, task_title, task_request, task_excerpt, compacting, memory_files, memory_updated_at, scheduled_pending, next_wake_at, recurring_tasks, retries, config_drift` |
| `topology.channels[]` | `{ id, label, count, agent_ids[], active_agents, policy, open, is_group, instance }` — messaging chat counts aggregated per channel type; `policy` is the most permissive `unknown_sender_policy` seen (`strict \| request_approval \| public`), `open` = public |
| `topology.edges[]` | `{ source, target }` — agent-to-agent destinations |
| `usage` | `{ tokens_today, cost_today_usd, cost_complete, peak_context_percent, unknown_models[], pricing_note, by_model[{model, tokens, cost_usd}] }` |
| `system` | `{ hostname, nanoclaw_version, cpu_percent, memory_used_mb, memory_total_mb, disk_used_gb, disk_total_gb, active_sessions, total_sessions, uptime_seconds, circuit_breaker_at, breaker_attempt, backup_at, backup_age_days, error_log_bytes, error_log_recent }` — hygiene values from `data/circuit-breaker.json`, the newest `data/backups/nanoclaw-backup-*`, and `logs/nanoclaw.error.log` |
| `alerts[]` | `{ id, kind, severity: "warning" \| "error", title, detail, agent_id? }` — pending decisions (`kind: "pending"`), exposure (`kind: "exposure"` — open channels other than CLI, unknown senders in the last 24 h), hygiene (`kind: "hygiene"` — stale backup, circuit breaker tripped in the last 24 h, version drift, config drift), tool timeout/long-running tools, high context (≥85%), recent log errors, source degraded |
| `delivery` | `{ delivered_today, failed_today, success_percent, avg_latency_ms, turns_today, turn_p50_ms, turn_p95_ms, scheduled_pending, recurring_tasks, next_wake_at }` — today's outbound deliveries (`delivered` table + `messages_out` timestamps), turn latency (`processing_ack.status_changed` − inbound timestamp), queued scheduled wakes (`messages_in.process_after` in the future) and recurring tasks (`recurrence` set) |
| `exposure` | `{ unregistered_total, unregistered_recent_24h, unregistered_messages, unregistered[{ channel, subject, reason, messages, first_seen, last_seen }], open_channels[], owners, admins, users, dm_mappings, memberships }` — unknown senders (`unregistered_senders`), open channels, roles/users (`user_roles`, `users`, `user_dms`, `agent_group_members`) |
| `pending[]` | Every queue waiting on a human: `{ id, kind: "approval" \| "question" \| "channel" \| "sender", title, detail, agent_id?, source?, subject?, created_at?, expires_at?, options[] }`. Read from `pending_approvals`, `pending_questions`, `pending_channel_approvals` and `pending_sender_approvals`; newest first. `subject` carries the requester handle/channel name (masked on the wall, full only inside the on-demand dialog); `options` are the available choices for questions. |

`agents[].task_title` is the newest OpenCode `session.title`; `task_request` is the newest wake-triggering `messages_in` row across the agent's sessions (task and agent-to-agent asks included; accumulated `trigger=0` context excluded), unwrapped from JSON envelopes, credential-redacted and ≤140 chars; `task_excerpt` is the newest assistant part (tool input summary, assistant text or reasoning, ≤140 chars); `compacting` when a `compaction` part belongs to that message; `memory_files` / `memory_updated_at` count `groups/<folder>/memory/**`. `agents[].mcp_servers` lists **server names only** from `container_configs.mcp_servers` (the env blocks hold credentials and are never read). `mounts` are container-side paths from `additional_mounts` (host paths are never exposed). `remote_*` fields summarise the ssh-mcp `audit.log` (allow/deny counts today, last command redacted and truncated).

`state` values: `running | idle | error | spinning_up | unknown` (`running` means the agent is actively working on a turn). Each agent also carries `active` (boolean), `phase` (`tool | thinking | responding | null`), `current_tool` and `tool_elapsed_ms`; these are derived from the session heartbeat, `processing_ack` claims and live OpenCode turn parts. `liveness` values: `alive | stale | unknown`.
`agent.primary` marks agents wired to at least one messaging channel (the frontend uses them as the routing-flow root layer).
Timestamps are normalized to UTC ISO; nanoclaw's naive local SQLite timestamps are interpreted as host-local time.

### GET /api/config/tree

Returns `{ "groups": [{ "id", "label", "files": [{ "path", "name" }] }] }` for
markdown config under `groups/`, `container/` (excluding `agent-runner`) and root
docs (`AGENTS.md`, `CLAUDE.md`, `README.md`). Metadata only; bodies are fetched on demand. Mock mode returns sample groups.

### GET /api/config/file?path=…

Returns `{ "path", "name", "content" }` (content capped at 20,000 characters).
Only allow-listed markdown paths under the nanoclaw root are served; anything
else (traversal, absolute paths, non-markdown, excluded dirs) returns 404.

### GET /api/agents/{id}/logs

Per-agent container log tail from `logs/groups/<folder>/container.log*` (rotation-safe,
last 256 KB per file read). Returns `{ "agent_id": "...", "lines": LogLine[] }`
(`limit` 1–500, default 200). 404 when the agent is unknown or mock mode has none. Origin-checked.

### GET /api/agents/{id}/tool-output

Newest OpenCode tool output (`opencode-xdg/opencode/tool-output/*`, from the agent's
current session): `{ "agent_id", "name", "timestamp", "excerpt" }` — excerpt is the
first 400 characters of the file, whitespace-collapsed and credential-redacted. 404
when the agent or its tool output is unknown. Origin-checked.

### GET /api/ui-state

Returns the host-level dashboard UI state: `{ "enabled": bool, "aliases": { "<exact summary>": "<alias>" }, "theme": "light" | "dark" | "system" | null, "dismissed_alerts": ["<alert id>"] }`.
`dismissed_alerts` lists the banner notices (alert `id`s) dismissed on the main
screen; they still appear in Operations. `enabled: false` means
`NANOCLAW_STATE_FILE` is unset — the frontend stays on its browser
`localStorage` cache. Origin-checked, `Cache-Control: no-store`.

### PATCH /api/ui-state

Partial update of the dashboard UI state (`aliases`, `theme` and/or
`dismissed_alerts`; omitted fields are preserved). Request body must be
`application/json` (415 otherwise); unknown fields and out-of-range values
return 422 (≤200 aliases, targets ≤200 chars, labels ≤120 chars,
`dismissed_alerts` a deduplicated list of ≤100 ids of 1–120 chars, whole file
≤64 KB). Returns the updated state with `enabled: true`, or 503 when storage is
disabled or unwritable. Origin-checked.

### GET /api/logs?limit=200&level=ERROR

Returns `{ "lines": [{ "timestamp", "level", "text" }] }`, newest last.
`limit` 1–500; `level` accepts a comma-separated filter (`ERROR`, `WARN`, `INFO`).
Tails `<NANOCLAW_ROOT>/logs/nanoclaw.log` (override with `NANOCLAW_LOGS_FILE`), ANSI-stripped,
rotation-safe, capped at 300 lines. Log lines can contain conversation text — treat the endpoint as sensitive LAN data.

### GET /api/agents/{agent_id}/messages?limit=50

Returns `{ "agent_id", "messages": [{ "id", "timestamp", "direction": "in"|"out", "source", "target", "content", "status"? }] }`
from up to the 3 most recently active sessions of that agent (newest first, content capped at 4,000 chars).
404 for unknown agent ids. Read-only view of `messages_in` / `messages_out` in session DBs.

## Error conventions

- HTTP errors use FastAPI's `{ "detail": "..." }` shape (403 origin, 404 unknown file/agent, 422 validation).
- WebSocket origin/max-client rejections use close code `4003`.

## Configuration

All backend settings use the `NANOCLAW_` prefix (see `backend/app/config.py`):
`NANOCLAW_ENABLED`, `NANOCLAW_ROOT`, `NANOCLAW_MOCK_PROFILE` (`default` | `demo`),
`NANOCLAW_POLL_INTERVAL_MS` (default 1000), `NANOCLAW_MAX_CLIENTS`,
`NANOCLAW_EVENT_BUFFER_SIZE`, `NANOCLAW_ALLOWED_ORIGINS`, `NANOCLAW_PRICING_FILE`,
`NANOCLAW_LOGS_FILE`.
