# Architecture Overview

The dashboard is a read-only observability wallboard for **NanoClaw**: a FastAPI
backend streams a state snapshot + activity events over WebSocket, and a
Vite + React + TypeScript single-page app renders a 1080p single-screen display
with an on-demand Operations view. Below 1024 px wide the same components stack
into a scrollable single column (see [Responsive fallback](#responsive-fallback-below-lg)).

## Data flow

```
nanoclaw checkout (read-only mount)
  ├─ data/v2.db                     → central reader (groups, configs, sessions, channels, pending decisions)
  ├─ data/v2-sessions/*/**.db       → session watchers (messages, tool state, acks, deliveries, heartbeat)
  ├─ data/v2-sessions/*/*/opencode-xdg/opencode/opencode.db + .../.claude-shared/projects/**/*.jsonl
  │                                  → incremental usage tracker (tokens/context/cost)
  ├─ data/v2-sessions/*/*/opencode-xdg/ssh-mcp/audit.log → ssh-mcp command audit (allow/deny counts, last command)
  ├─ logs/groups/*/container.log    → per-agent container log tail (REST on demand)
  ├─ logs/nanoclaw.log              → log tailer
  └─ package.json, /proc            → host metrics + version

backend/app/telemetry/nanoclaw/source.py
  → polls readers (~1 s), builds DashboardSnapshot + ActivityEvents
  → WebSocket /ws/events (snapshot + activity frames)
  → REST GET endpoints for on-demand detail (state, config, logs, messages)

frontend (React 19 + Tailwind v4 + shadcn/ui)
  → useDashboardStream (WS + /api/state seed)
  → DisplayHeader · AttentionBanner · RoutingFlow · ActivityFeed · ActiveWork · AgentSheet · NeedsYouDialog · OpsDialog
```

Both the live source (`NANOCLAW_ENABLED=true`) and the mock source produce the
same schema (`schema_version` `1.8.0`). If the live source cannot be opened, the
backend serves an explicit `unavailable` snapshot — **it never silently shows
mock data on a live display**. Mock mode (`NANOCLAW_ENABLED=false`) intentionally
renders synthetic data and labels the UI “Mock data”.

## Backend (`backend/app/`)

| Module | Responsibility |
|---|---|
| `main.py` | FastAPI app, lifespan telemetry loop, read-only HTTP routes, `/ws/events` |
| `config.py` | `pydantic-settings` (`NANOCLAW_` prefix): source, poll interval, origins, pricing/log paths |
| `security.py` | Strict origin validation: loopback/LAN hosts or explicit `NANOCLAW_ALLOWED_ORIGINS`; blocks public/DNS-rebinding hosts |
| `events.py` | `EventHub`: latest snapshot + bounded activity buffer flushed on connect, fan-out, max clients (4003) |
| `models.py` | Canonical Pydantic protocol models (`SCHEMA_VERSION`, `DashboardSnapshot`, `ActivityEvent`, …) |
| `pricing.py` | Editable model pricing table + context limits → estimated token cost (USD per million tokens) |
| `util.py` | Timestamp normalization (naive local → UTC), text summaries, token helpers |
| `logging.py` | structlog JSON logging to stderr |
| `telemetry/base.py` | `TelemetrySource` interface + `UnavailableSource` |
| `telemetry/mock.py` | Mock source: `default` and `demo` profiles including topology, usage, pending decisions, logs, sample messages; simulates up to 3 concurrent working agents cycling start/stop, tool/phase and `task_title`/`task_request`/`task_excerpt` |
| `telemetry/nanoclaw/central.py` | Read-only `v2.db` reader with explicit schema probe (`SchemaError` on missing required tables/columns) |
| `telemetry/nanoclaw/source.py` | Live source: session watchers, topology, alerts, live active-state derivation, snapshot assembly, REST data |
| `telemetry/nanoclaw/hygiene.py` | Read-only hygiene files: `data/circuit-breaker.json`, `data/upgrade-state.json`, `versions.json`, newest `data/backups/nanoclaw-backup-*`, `logs/nanoclaw.error.log` (size + error lines in last 256 KB), `schema_version`, `groups/*/container.json` for drift |
| `telemetry/nanoclaw/ssh_audit.py` | Read-only ssh-mcp `audit.log` reader: allow/deny counts for today + last command (credential patterns redacted, truncated) |
| `telemetry/nanoclaw/opencode_status.py` | Live turn-state reader for OpenCode DBs: running tool/thinking/responding phases, tool start times and tool start/finish activity events |
| `telemetry/nanoclaw/usage.py` | Incremental usage tracker: OpenCode `opencode.db` (rowid-incremental assistant turns with recorded cost) + Claude-style JSONL (backfill today from EOF backwards, tail appended bytes); dedupes assistant message ids |
| `telemetry/nanoclaw/logs.py` | Rotation-safe log tailer (ANSI strip, level parse, 300-line ring) |
| `telemetry/nanoclaw/host.py` | CPU from `/proc/stat` deltas, memory, disk of the nanoclaw mount, uptime, version |
| `telemetry/nanoclaw/config_files.py` | Allow-listed markdown config tree reader (groups/, container/, root docs; 20 KB cap) |
| `backup/` | Host-side backup/restore **library + CLI** (`python -m app.backup.cli`); not wired to HTTP |

### Live reader notes

- SQLite is opened read-only (`mode=ro`, `PRAGMA query_only=ON`). Session DBs are only queried when their mtime changes.
- Required central tables are probed at startup: `agent_groups`, `sessions`, `container_configs`, `messaging_groups`, `messaging_group_agents`, `agent_destinations`; `pending_approvals`, `pending_questions`, `pending_channel_approvals`, `pending_sender_approvals`, `unregistered_senders`, `user_roles`, `users`, `user_dms` and `agent_group_members` are optional (probed per column before querying).
- Topology comes from real wiring: `messaging_group_agents` (chat → agent) aggregated per channel type, plus `agent_destinations` where `target_type='agent'` (agent → agent). There is no guessed “orchestrator”; primary agents are those wired to channels.
- Token/context usage is read from OpenCode session DBs (`message.data` JSON: `tokens`, `cost`, `modelID`) and Claude-style JSONL (`message.usage`), for today only. Claude-style entries use pricing from `backend/app/pricing.py` or `NANOCLAW_PRICING_FILE`; OpenCode costs are taken directly when recorded. Other harnesses show “—”.
- **Active/working state** combines signals: fresh session `.heartbeat` mtime (touched while a turn streams, ≤15 s), `processing_ack` claims (status `processing`, ≤120 s with freshness guard), live OpenCode turn parts (a `running` tool part, or an open assistant message → thinking/responding), and Claude `container_state` for the Claude provider. `state="running"` and `active=true` mean the agent is currently working; containers that are merely up are `idle`. Tool progress comes from opencode parts or `container_state`; OpenCode tool start/finish transitions also emit `tool` activity events. A `running` OpenCode tool part only counts when it belongs to the session's newest message: an interrupted/killed turn can leave an orphaned `running` part, and any newer message proves the agent moved past it. (A stale part in the newest message is still capped at 30 minutes.)
- Stale-heartbeat alerts were removed: this nanoclaw runtime does not update `.heartbeat` continuously while idle, so alerts cover tool runs exceeding their declared timeout / 5 minutes instead.
- Alerts: pending decisions (`kind: "pending"` — one summary alert counting approvals, questions and channel/sender requests), exposure (`kind: "exposure"` — open channel other than the local CLI, unknown senders active in the last 24 h), tool runs exceeding timeout or 5 minutes, context ≥85%, recent log errors, source degraded.
- Hygiene: `HygieneReader` samples breaker/upgrade/versions/backup/error-log/schema (mtime-cached) and compares `groups/<folder>/container.json` (provider, model, effort, skills) with `container_configs` for `config_drift`. Alerts (`kind: "hygiene"`): `backup-stale` (> `NANOCLAW_BACKUP_STALE_DAYS`, default 7), `circuit-breaker` (trip within 24 h), `version-drift` (`upgrade-state.json` vs `package.json`), `config-drift`. Alerts are ordered pending → exposure → hygiene.
- Scheduling/delivery: `SessionWatcher.metrics()` (cached until an inbound/outbound DB mtime changes) counts future `process_after` wakes, recurrence rows, retries (`tries > 0`), today's `delivered` rows (+ delivery latency vs `messages_out.timestamp`) and today's `processing_ack` turn latencies (p50/p95). Session `inbox/`/`outbox/` directories give per-message attachment counts.
- Task state: `opencode_status.py` reads the newest OpenCode `session.title` (`task_title`), a `compaction` flag, and a live ≤140-char `excerpt` from the newest assistant content part — tool input summary (`Bash: …`, `Read: <path>`, `WebSearch: <query>`; ≤110 chars, credential-redacted via `ssh_audit.redact_command`), assistant text or reasoning. Parts of the newest message win; recent assistant parts are a fallback; user/system prompt parts are excluded and older DBs without `message.data` degrade to the part-only query. `source.py` derives `task_request` from the newest `trigger = 1` row in each session's `messages_in` (latest across all of the agent's sessions; task and agent-to-agent asks included), unwrapped via `extract_text`, collapsed/redacted with `redact_command`, ≤140 chars. It counts `groups/<folder>/memory/**` files and serves the per-agent container log + latest `tool-output` excerpt on demand.
- Capability surface: `container_configs.mcp_servers` contributes **server names only** (its env blocks hold literal credentials — never read them); `additional_mounts` contributes container paths only. `agents[].remote_*` summarises the ssh-mcp audit log, with obvious credential patterns redacted.
- Pending decisions come from four tables: `pending_approvals` (status `pending`, incl. `expires_at`/`options_json`), `pending_questions` (question title + choice labels), `pending_channel_approvals` and `pending_sender_approvals` (envelope text unwrapped by `util.extract_text`).)

## Frontend (`frontend/src/`)

| Area | Files | Notes |
|---|---|---|
| Foundation | `index.css`, `components/ui/*`, `components.json` | Tailwind v4 + shadcn/ui (new-york) primitives, CSS-variable light/dark tokens, self-hosted Geist fonts |
| State | `hooks/useDashboardStream.ts`, `hooks/useFetchJson.ts`, `hooks/useTheme.ts`, `hooks/useAliases.ts`, `hooks/useDismissedAlerts.ts`, `hooks/useElementSize.ts`, `hooks/useNow.ts`, `lib/uiState.ts` | WS reconnect with `/api/state` seed; theme, activity aliases and dismissed banner notices synced from host state (`GET`/`PATCH /api/ui-state`, polled every 30 s + on focus) with browser `localStorage` (`nanoclaw-theme`, `nanoclaw-aliases`, `nanoclaw-dismissed-alerts`) as cache and client-only fallback; on-demand fetches for ops views |
| Display | `components/display/DisplayHeader.tsx`, `AttentionBanner.tsx`, `RoutingFlow.tsx`, `ActivityFeed.tsx`, `ActiveWork.tsx`, `ActivityDialog.tsx`, `AgentSheet.tsx` | KPI header, conditional attention banner (read-only contextual actions: Open agent / View logs / Details; per-notice dismiss × stored host-wide, dismissed alerts remain in Operations → Alerts with Restore), layered routing flow, filterable live activity (identical events collapsed with a `(nn)` repeat counter — grouped within the active tab so hidden kinds don't split a run — exact-match aliases applied per summary), active-work strip under the feed (one card per working agent: tool/phase, live excerpt first + latest request beneath (session title fallback), elapsed; uniform 1px state-colour border; 180 ms fade-in, 420 ms fade-out then removal, reflow; click opens the agent sheet), activity detail dialog with Add alias / Edit / remove alias, agent drill-down sheet |
| Operations | `components/ops/OpsDialog.tsx` | Full-screen tabs: Overview, Usage, Configuration browser, Logs, Backup CLI instructions — all read-only |
| Pure logic | `lib/flowLayout.ts`, `lib/format.ts`, `lib/channels.ts`, `lib/activityMeta.ts`, `lib/activityGroups.ts`, `lib/activeWork.ts`, `lib/aliases.ts`, `lib/uiState.ts`, `lib/types.ts`, `lib/config.ts` | Layered routing layout (parent-adjacent columns, barycentric vertical placement, back-edge detection), formatting, icons, consecutive-repeat activity grouping + repeat-count label, active-work derivation + tool/phase icon map, alias map parsing + exact-match resolution, host UI-state client/sync store, TS mirror of backend models |
| Shell | `App.tsx`, `main.tsx`, `components/ErrorBoundary.tsx` | 3-zone wall display: header / banner / 60-40 grid; the right column is a grid of ActivityFeed + ActiveWork (`minmax(0,1fr)` / `auto`, so the feed fills the rest and ActiveWork sizes to its rows) |

### Routing flow layout

`computeFlowLayout(snapshot)` is a pure function:
1. Builds undirected adjacency from agent-to-agent edges.
2. Primaries = agents marked `primary` (wired to a channel) or wired via `channel.agent_ids`; if none, the highest-degree agent.
3. BFS depth from primaries; disconnected agents go to the **Unlinked** tray.
4. Columns: channels occupy the leftmost column(s); each agent is placed in the nearest free column to the right of its furthest earlier-layer neighbour ("parent") — ideally one column over, spilling further right only when intermediate columns are full (max 8 rows each). Children therefore stay adjacent to their head agent while layers can share a column.
5. Vertical placement: nodes are ordered and positioned by the vertical centre (barycentre) of already-placed neighbours to their left; a pool-adjacent-violators pass enforces the minimum row gap (24 px for agents), so nodes never overlap. Siblings stack symmetrically around their parent when the column fits inside the canvas band; otherwise the column is shifted as a block to remain within the padding. The tallest column sets the canvas height.
6. Edge routing: endpoints attach to per-side ports spread across the node edge, ordered by the neighbour's vertical position — a same-column neighbour always faces the node it links to (upper card → bottom port, lower card → top port). Reciprocal agent links collapse into **one bi-directional connection** (drawn left-to-right when the pair spans columns), and every connection — channels included — renders as the same dotted line with no arrowheads. Adjacent-column edges stay inside the shared gutter as short S-curves; edges spanning columns route orthogonally through free horizontal gaps between rows (falling back to an outer lane); a same-column link between stacked neighbours is one S-curve between the facing ports in the gutter beside the column, and only a link with other cards between them loops out to the left gutter and around the nearest outer lane. No path crosses a node rectangle. Each edge carries `reversePath`: the same route drawn from target back to source (used when a message travelled that way).
7. Message flow: each recent `ActivityEvent` whose `source_node` / `target_node` match a connection sends a blue **dot** along it in the direction the message moved — 1 s from source to destination, 1 s hovering at the destination, then a 300 ms fade (`getPointAtLength` over a hidden guide path; `prefers-reduced-motion` skips the travel and shows the dot at the destination). Events still flash the source/target node border; tool events (target `tool`) send no dot. HTML nodes sit over an SVG edge layer in the same scaled coordinate space (ResizeObserver).

### Responsive fallback (below `lg`)

- Widths ≥ 1024 px are the wallboard: `index.css` pins `html/body/#root` to `height: 100%` with `body { overflow: hidden }`, `App` is a fixed-height flex column and `main` is the 3:2 grid. It never scrolls.
- Below 1024 px a `@media (max-width: 1023.98px)` rule in `index.css` lifts that lock (`height: auto`, `body { min-height: 100dvh; overflow-y: auto }`) and the same cards stack in one scrollable column.
- `RoutingFlow` detects the breakpoint (`matchMedia('(max-width: 1023.98px)')`) and draws its canvas at a fixed `0.9` scale with the viewport height set to the scaled layout height and `overflow-x: auto`, so the flow pans horizontally at a legible size instead of shrinking to the 0.35 minimum fit.
- `ActivityFeed` is capped at `70dvh` on those widths and keeps scrolling inside its `ScrollArea`; `ActiveWork` stacks beneath it at `h-80` (320 px) and scrolls inside its own scroll container.
- `OpsDialog` hides the **Backup** tab (host-side restore instructions) below `lg`, and falls back to the Overview tab if Backup happened to be the selected tab. The same breakpoint is exposed to components by `hooks/useCompactViewport.ts`.
- ≥ 1024 px takes the unchanged fit-to-box branch (`scale = clamp(width/layout.width, height/layout.height, 0.35 … 1.12)`), so TV rendering is unaffected.

### Design system

- Flat surfaces: solid `card` background, uniform 1px border (state colour on the whole border — success for working, destructive for errors, default when idle; no thick coloured side bars), no gradients/glows.
- Tokens in `index.css` for light and dark (`oklch`); status colors `success`, `warning`, `destructive`, `info`.
- Typography: self-hosted Geist Sans + Geist Mono via `@fontsource-variable/*` (no CDN).
- Accessibility: node buttons have descriptive labels, feed has `role="log"`, dialogs/sheets are Radix-based, animations respect `prefers-reduced-motion` (active-work cards skip the fade and are removed immediately).
- Active-work cards: 180 ms fade/slide in, 420 ms fade out before removal; translated into the `work-card-in` / `work-card-out` keyframes in `index.css`. A fading card is lifted out of the grid flow (position measured and frozen, rendered absolutely for the fade) so the remaining cards reflow at once and the panel height only counts live tasks.
- Active-work height: the panel reserves one card row minimum (`7.75rem` grid) and grows a row at a time as cards wrap left-to-right (3 per row on a 1080p TV), capped at `min(45vh, 27rem)` — 3 rows at 1080p, 2 rows at 720p — then scrolls; it shrinks back as tasks finish (the grid row is `auto`, ActivityFeed takes the rest).

## Security & deployment

- Trusted-LAN, read-only. No auth; put the frontend behind a VPN/reverse proxy for anything beyond the LAN.
- Read-only nanoclaw mount (`NANOCLAW_HOST_DATA` → `/nanoclaw:ro`); no writable volumes in Compose.
- Nginx proxies `/ws/` and `/api/` to the backend, sets a self-only CSP (fonts no longer come from Google).
- Threat model: `docs/threat-models/2026-12-31.md` (supersedes `2026-07-25.md`).

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `NANOCLAW_ENABLED` | `false` | `true` = live SQLite/JSONL source; `false` = mock |
| `NANOCLAW_ROOT` | `~/nanoclaw` | nanoclaw checkout root (read-only) |
| `NANOCLAW_MOCK_PROFILE` | `default` | `default` or `demo` mock profile |
| `NANOCLAW_POLL_INTERVAL_MS` | `1000` | Poll/stream cadence |
| `NANOCLAW_ALLOWED_ORIGINS` | empty | Comma-separated explicit browser origins; empty = same-host LAN only |
| `NANOCLAW_PRICING_FILE` | built-in | JSON pricing/context-limit overrides |
| `NANOCLAW_LOGS_FILE` | `<root>/logs/nanoclaw.log` | Log file to tail |
| `NANOCLAW_MAX_CLIENTS` | `50` | WebSocket client cap |
| `NANOCLAW_EVENT_BUFFER_SIZE` | `100` | Buffered activity frames for reconnects |
| `VITE_BACKEND_WS_URL` | same-origin | Frontend WebSocket override |

## Testing

- Backend: `pytest` — app routes/origins, WS frames, mock source, live source against a synthetic nanoclaw fixture (SQLite + JSONL + logs), schema guard, usage tracker, log tailer, pricing/security, backup library + CLI.
- Frontend: `vitest` — flow layout, routing flow, activity feed filters, consecutive-repeat activity grouping, activity aliases (hook, feed substitution, dialog editor, host sync), dismissed banner notices (hook + host sync, banner dismiss, Operations restore), header, attention banner, theme hook (including host sync).
- Manual/browser verification: run the demo mock profile and check light/dark at 1920×1080 and 1280×720; also check a phone viewport (e.g. 390×844) for the scrolling fallback (page scrolls, flow pans horizontally, feed stays capped, no horizontal page overflow).
