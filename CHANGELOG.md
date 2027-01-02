# Changelog

## [Unreleased]

### Changed

- **Latest request on active work (schema 1.8.0)** — `AgentSnapshot.task_request`
  carries the newest wake-triggering `messages_in` row across an agent's sessions
  (`trigger = 1`; task and agent-to-agent asks included, accumulated context
  excluded), unwrapped from JSON envelopes, credential-redacted and bounded to
  140 chars. The Active work card uses it as the muted byline (falling back to
  the session title when no request exists); the Agent sheet's **Working on**
  block leads with it above the live excerpt. Mock profiles carry the same
  field. See ADR 0052.
- **Routing flow: direct same-column links** — a connection between two agents
  stacked in the same column (e.g. mr-vibecoder ↔ Frontend Engineer on the live
  hosts) used to leave the card, run out to the top/bottom lane and come back in
  a handful of elbows. Ports on each side now order a same-column neighbour so
  the pair faces each other, and a stacked pair draws one short S-curve in the
  gutter beside the column instead; only links with other cards between them
  keep the outer-lane loop. See ADR 0051.
- **Routing flow: one bi-directional dotted connection + travelling message
  dots** — reciprocal agent links collapse into a single edge (drawn
  left-to-right when the pair spans columns) and every channel/agent link now
  renders as the same plain dotted line with no arrowheads. Each recent
  `ActivityEvent` whose source/target nodes match a connection sends a blue dot
  along it in the direction the message moved (1 s travel, 1 s hover at the
  destination, 300 ms fade; `prefers-reduced-motion` shows it at the destination
  without travelling). The old solid/dotted edge distinction and the pulsing
  hot-edge animation are gone; the legend gained a **Message** entry. Frontend
  only — no telemetry schema change (still 1.7.0). See ADR 0049.

### Fixed

- **Message dots for reverse-direction messages** — `reversePath()` split path
  data on whitespace only, so the cubic routes the router emits (`M x y C x y,
  x y, x y`) kept their trailing commas and yielded `NaN` coordinates. Any
  message travelling against the connection's stored direction (an agent
  answering Marvin or another agent, an agent's reply out to a channel) got an
  invalid guide path, its dot stuck at the start point and invisible, and the
  console logged `<path> attribute d: Expected number`. Commas are now
  normalised before parsing, so every edge has a valid reverse path, and the
  dot's staleness margin is 10 s (skips the WebSocket's connect backlog while
  tolerating a few seconds of watcher lag). Tests assert finite coordinates for
  every routed edge.
- **Repeat counter in the Messages/Tools/Alerts tabs** — activity repeats are now
  grouped *after* the tab filter instead of over the whole stream, so a repeating
  message (e.g. the per-minute ProtonMail new-mail check) collapses into one
  `… (nn)` row in the **Messages** tab even when tool events arrived between the
  repeats (those rows are hidden there). In **All** nothing is filtered, so the
  same rows still appear separately with the tool rows visibly between them, and
  counters may legitimately differ per tab. Amends ADR 0039 — see ADR 0050.

## [1.5.0] — 2027-01-02

### Added

- **Dismissible notices** — the attention banner's displayed notice gets a
  dismiss (×) button that clears it from the banner; dismissals are stored in
  the host UI state (`dismissed_alerts` in `NANOCLAW_STATE_FILE` via
  `GET`/`PATCH /api/ui-state`) so every device pointed at the backend clears
  the same notice, with browser `localStorage` (`nanoclaw-dismissed-alerts`)
  as cache and demo/local fallback. Dismissed notices still show in
  Operations → Overview → Alerts with a **dismissed** badge and a **Restore**
  button, and stay hidden in the banner until restored (keyed by alert id).
  No telemetry schema change (still 1.7.0). See ADR 0047.

### Changed

- **README + screenshots refresh** — new 1920×1080 dark/light screenshots and
  social preview taken from the public demo showing the Active work panel,
  uniform borders, live excerpts and the dismissible banner; corrected the
  "GET-only / no write routes" claims to document `PATCH /api/ui-state` and the
  dashboard-owned state file (with the ui-state threat model), and refreshed
  the feature/Operations/testing/coverage/repo-structure sections plus
  `frontend/README.md`.
- **Live work excerpt** — `AgentSnapshot.task_excerpt` (and the Active work
  card's main line + AgentSheet) now tracks what the agent is actually doing:
  the newest assistant part in the OpenCode DB — a credential-redacted tool
  input summary (`Bash: …`, `Read: <path>`, `WebSearch: <query>`, ≤110 chars),
  assistant text or reasoning — preferring the newest message, falling back
  to recent assistant parts, ignoring user/system prompts and degrading to the
  part-only query on older DBs without `message.data`. Also hardened
  `ssh_audit.redact_command` to consume the credential scheme (e.g.
  `Authorization: Bearer <token>` masks the token value, not just the scheme).
  Previously only the newest message's `text` part counted (usually absent
  mid-turn), so cards showed only the static OpenCode session title
  (`task_title` stays the session title; the card now shows the live excerpt
  first with the title beneath). Excerpts stay ≤140 chars; no schema change
  (still 1.7.0). See ADR 0048.
- **Uniform card borders** — Routing-flow agent nodes and Active work cards
  use a uniform 1px border in their state colour (success for working,
  destructive for errors, default when idle) instead of a thick coloured left
  border.
- **Active work auto-height** — the panel now reserves one card row by default
  (3 cards per row on a 1080p TV) and grows row by row as more tasks are
  active (capped at 3 rows / `min(45vh, 27rem)`, then scrolls), shrinking back
  as tasks finish; the right column is now `minmax(0,1fr)` feed + `auto`
  ActiveWork instead of a fixed 80/20 split. Fading cards are lifted out of
  the grid flow (frozen position, absolute overlay) so the remaining cards
  reflow immediately and a hand-off no longer bounces the panel to 2 rows for
  the 420 ms fade.

### Added

- **Active work panel** — a strip under **Live activity** with one card per
  currently working agent (agent tile + name, tool icon/name or
  Thinking/Responding, task title + excerpt, tool elapsed time). Cards fill
  left-to-right / top-to-bottom, fade in in 180 ms, fade out in 420 ms before
  removal and the remaining cards reflow; clicking a card opens the agent
  sheet. The right column is now an 80/20 grid — `ActivityFeed` plus
  `ActiveWork` at `minmax(12rem,1fr)` (about 20% of the column on a 1080p
  wallboard, and never shorter than one card row); below `lg` the panel stacks
  under the feed at `h-80`. The mock source now simulates up to 3 concurrent
  working agents with staggered start/stop, tool/phase changes and
  `task_title` / `task_excerpt` (it previously ran one agent and had no task
  fields). No schema change (still 1.7.0).
- **Instance hygiene (schema 1.7.0)** — reads `data/circuit-breaker.json`
  (`circuit_breaker_at`, `breaker_attempt`), `data/upgrade-state.json`
  (`upgrade_version`, `upgrade_at`), `versions.json` (`onecli_versions`),
  `v2.db.schema_version`, the newest full backup in `data/backups/`
  (`backup_at`, `backup_age_days`), and `logs/nanoclaw.error.log`
  (`error_log_bytes`, `error_log_recent` error lines in the last 256 KB).
  Per-agent `config_drift` compares `groups/<folder>/container.json`
  (provider/model/effort/skills) with `container_configs`. New `hygiene` alerts:
  `backup-stale` (> `NANOCLAW_BACKUP_STALE_DAYS`, default 7), `circuit-breaker`
  (trip in the last 24 h), `version-drift`, `config-drift`; alerts are now
  ordered pending → exposure → hygiene so the banner prioritises human action
  over infrastructure. Operations → Overview gains a **Hygiene** card; a drifted
  agent shows a **config drift** badge in the AgentSheet. See ADR 0046.
- **Scheduling & delivery metrics (schema 1.6.0)** — per-day delivery summary
  (`delivered_today`, `failed_today`, `success_percent`, `avg_latency_ms`),
  turn latency (`turns_today`, `turn_p50_ms`, `turn_p95_ms` from
  `processing_ack.status_changed` vs inbound timestamp), queued scheduled wakes
  and recurring tasks (`messages_in.process_after` in the future, `recurrence`),
  per-agent `scheduled_pending` / `next_wake_at` / `recurring_tasks` / `retries`,
  per-event `attachments` count (session `inbox/` + `outbox/` dirs), and a header
  wake chip when the next wake is within 60 minutes. Operations → Overview gains
  a **Delivery & schedule today** card; AgentSheet shows scheduled, next wake
  and retries; ActivityDialog shows the attachment count. See ADR 0045.
- **What an agent is working on (schema 1.5.0)** — OpenCode `session.title`
  (`task_title`), the newest `text` part of the current message (`task_excerpt`,
  ≤140 chars), a `compacting` flag when a `compaction` part belongs to that
  message, and the agent's memory size (`groups/<folder>/memory/**` count +
  last update). New REST routes `GET /api/agents/{id}/logs` (per-agent
  `logs/groups/<folder>/container.log*` tail) and
  `GET /api/agents/{id}/tool-output` (first 400 chars of the newest OpenCode
  tool-output file, credential-redacted). AgentSheet shows a **Working on**
  block (title, excerpt, compacting badge), memory, a **Container log** tail and
  **Latest tool output**. See ADR 0044.
- **Exposure & access signals (schema 1.4.0)** — reads what is outside the wiring:
  `unregistered_senders` (count, recent-24h, message totals, per-sender rows),
  `messaging_groups.unknown_sender_policy` / `is_group` / `instance` (per-channel
  policy + `open` flag; `open` non-CLI channels raise an `exposure` alert and get a
  warning dot on the flow), `user_roles` / `users` / `user_dms` /
  `agent_group_members` (owners, admins, users, memberships), and per-agent
  capability surface: `effort`, **MCP server names only** (never the env blocks),
  container-side mount paths, and ssh-mcp audit counts (`remote_commands_today`,
  `remote_denied_today`, redacted last command) from
  `opencode-xdg/ssh-mcp/audit.log`. Operations gains an **Access** tab (sender
  policies per channel, unknown-sender table) and an Overview **Exposure** card;
  AgentSheet shows effort, tools, mounts and remote commands. See ADR 0043.
- **Pending decisions / "Needs you" (schema 1.3.0)** — the dashboard now reads
  every queue that waits on a human, not just `pending_approvals`:
  `pending_questions` (multiple-choice agent questions), `pending_channel_approvals`
  (new channel/DM requests) and `pending_sender_approvals` (new sender requests),
  plus the `expires_at` / `options_json` fields of `pending_approvals`. The
  snapshot gains `pending[]` (`PendingDecision`: kind, title, detail, subject,
  options, created_at, expires_at) and the attention banner shows one
  `pending-decisions` alert ("N decisions waiting on you — 2 questions · 9
  channel requests · oldest 181d") with a **Review** action. New
  `NeedsYouDialog` lists each decision with kind, source, subject, age, expiry
  and choice labels; the header gains a **Decisions** counter. `messages_in`
  envelope text for pending rows is unwrapped (nested `message.content` JSON).
  Mock profiles carry the same fields; activity kind `question` added.
  See ADR 0042.
- **Repeat counter for consecutive identical activity messages** — in the live
  activity feed, consecutive identical events collapse into a single row
  suffixed with `(nn)` (e.g. `ProtonMail MCP new-mail check (4)`) instead of
  repeating the same row; a different event between them starts a new row and
  restarts the counter. Works with aliases (`[alias] (nn)`). Display-only: no
  schema or backend change. See ADR 0039.
- **Host-level dashboard UI state (aliases + theme)** — aliases and the selected
  theme are now stored in a dashboard-owned JSON file (`NANOCLAW_STATE_FILE`,
  Compose mounts `${NANOCLAW_HOST_STATE:-./state}` at `/data`) via
  `GET`/`PATCH /api/ui-state`, so an alias or theme set on one screen shows up on
  the TV (polled every 30 s and on focus). Browser `localStorage` stays as cache
  and as the client-only fallback when no state file is configured (the public
  demo keeps writes disabled). `PATCH /api/ui-state` is the only write route,
  origin-checked, JSON-only, size-limited, written atomically, and never touches
  the read-only NanoClaw mount. See ADR 0038 and
  `docs/threat-models/2027-01-02-ui-state.md`.
- **Live activity message aliases** — select a recurring message in the live
  activity feed and choose **Add alias** (next to **Open agent**) to replace
  every occurrence of that exact message text with a short label in the stream.
  Expanding a substituted message offers **Edit / remove alias** to change or
  remove it. Aliases are cached in browser `localStorage` (`nanoclaw-aliases`)
  and synced to the host when `NANOCLAW_STATE_FILE` is configured (see above);
  no schema change or new dependency. See ADR 0037.

- **Live working-state indicator (schema 1.2.0)** — `AgentSnapshot.active` +
  `phase` (`tool | thinking | responding`). The live source derives real work
  from heartbeats, `processing_ack` claims, Claude `container_state` and a new
  read-only OpenCode turn-part reader (`opencode_status.py`); OpenCode tool
  transitions emit `tool` activity events. Working nodes show a green border,
  pulsing dot, spinner and live tool/phase ("Bash 4s", "Thinking…",
  "Responding…"); only active turns count in the header (no more 13/14
  "running" from stale container rows). See ADR 0034.

- **Contextual attention banner actions** — the banner now offers read-only
  actions that fit the alert: **Open agent** for agent-scoped alerts (opens the
  agent sheet), **View logs** for log alerts (opens Operations → Logs), and
  **Details** for the Operations overview. No write routes or tokens added.

### Fixed

- **Operations Backup tab hidden on mobile** — below the `lg` breakpoint
  (1024 px) the Operations dialog no longer shows the **Backup** tab (host-side
  restore instructions); if Backup was the active tab it falls back to
  Overview. Desktop/TV Operations is unchanged. The compact breakpoint check is
  now a shared `useCompactViewport` hook (also used by `RoutingFlow`). See
  ADR 0041.

- **Phone / narrow viewport: the page scrolls and the routing flow renders** —
  below the `lg` breakpoint (1024 px) the `html/body/#root` height lock and
  `body { overflow: hidden }` are lifted so the page scrolls as a single column
  with `min-height: 100dvh`; `RoutingFlow` no longer collapses to a 0 px
  viewport (it draws at a fixed 0.9 scale in a horizontally pannable canvas) and
  `ActivityFeed` caps at `70dvh` with its own scroll. Widths ≥ 1024 px
  (1080p/720p TVs) render exactly as before. See ADR 0040.

- **Stale active tool after an interrupted turn** — `OpenCodeStatusReader` now
  only treats a `running` tool part as live when it belongs to the session's
  newest message. An orphaned `running` part left by a killed/interrupted
  OpenCode turn no longer keeps the agent "working" or raises a long-running
  tool alert once a newer message exists. See ADR 0035.

- **Accurate activity pulses + edge routing (schema 1.1.0)** — `ActivityEvent` now
  carries `source_node` / `target_node`, so only the edge actually involved in
  an event pulses (channel↔agent or agent↔agent; tool events pulse the node
  only). Back edges are dotted and use the shared gutter (or a free row lane when
  spanning columns) so paths never hide behind boxes. See ADR 0033.

- **Read-only dashboard protocol (schema 1.0.0)** — `DashboardSnapshot` + `ActivityEvent`
  frames over `/ws/events`, with GET-only `/api/state`, `/api/config/tree`,
  `/api/config/file`, `/api/logs` and `/api/agents/{id}/messages`. Live failures
  now surface as an explicit `unavailable` source instead of silently showing
  mock telemetry. See ADR 0028.
- **Token, context and cost usage** — incremental tailer for Claude-style
  session JSONL backfills today's usage from EOF, tracks context-window %
  and estimates cost from an editable pricing table (`backend/app/pricing.py`,
  `NANOCLAW_PRICING_FILE`). See ADR 0031.
- **Attention alerts** — pending approvals, stale heartbeats, context ≥85%,
  recent log errors and source-degraded banners.
- **Operations view** (read-only) — Overview (host, channels, sessions, agents),
  Usage, Configuration browser, Logs tail and Backup CLI instructions.
- **Agent drill-down** — recent messages fetched on demand from session DBs.
- **New UI** — Tailwind v4 + shadcn/ui component blocks, flat light/dark theme,
  self-hosted Geist fonts (no Google Fonts CDN), layered routing flow replacing
  the pseudo-orchestrator tree, KPI header, filterable live activity feed. See
  ADRs 0029, 0030.
- **Host-side backup CLI** — `python -m app.backup.cli create|list|plan|restore-script`
  in `docs/BACKUP.md`; backup/restore is no longer exposed over HTTP. See ADR 0032.

### Changed

- **Routing flow layout** — columns now follow the parent agent (nearest free column to the right, ideally `parent column + 1`) and vertical placement is barycentric with a pool-adjacent-violators pass, so children sit beside their head agent, sibling agents centre symmetrically around their parent when the column fits, and cards never overlap. Agent row gap increased to 24 px for cleaner edge routing. See ADR 0036.
- **Backend readers** — split live source into `central`, `usage`, `logs`, `host`
  and `config_files` modules; read-only SQLite (`mode=ro`, `query_only`), session
  DBs polled only when mtime changes, persistent schema probe.
- **Security** — removed `/api/backup/*`, `NANOCLAW_BACKUP_TOKEN` and
  `VITE_BACKUP_TOKEN`; tightened origin validation (public hostnames rejected
  unless explicitly allow-listed); self-only CSP; removed writable backup volume.
- **Compose/env** — read-only nanoclaw mount only; demo override uses no host
  mount; `.env.example` cleaned up.
- **Dependencies** — removed unused `orjson` (fixes `pip-audit` advisories);
  synced `backend/pyproject.toml` to `requirements.txt`; added shadcn/Radix,
  CVA, clsx, tailwind-merge, tw-animate-css, Fontsource Geist packages; added
  frontend lint step to CI.
- **Docs** — README, API, ARCHITECTURE, AGENTS, THIRD_PARTY, threat model
  (`2026-12-31`), `docs/BACKUP.md`; removed finished `docs/v2-plan.md`/`v3-plan.md`.
- **Demo profile** — mock now models channels → primary agent → peers with
  synthetic usage, logs and approvals.

### Security

- `pip-audit` clean after removing `orjson`; `npm audit --audit-level=high` clean.
- Threat model refreshed: `docs/threat-models/2026-12-31.md`.

## [1.4.0] — 2026-09-21

### Added

- **Backup / restore for nanoclaw config** — a Backup & restore panel on the
  Nanoclaw Instance details screen. Backups read the read-only nanoclaw mount
  and write archives + host-side restore scripts into `backups/` (mounted at
  `/backups` in Docker). Categories: full system, agents (all or specific),
  orchestrator rules, channels & wirings, users & roles, memory, scheduled
  tasks, environment (`.env`, passphrase-encrypted), conversation history.
  Restore runs on the nanoclaw host via a generated `restore.sh`
  (`plan`/`restore`/`import` modes, conflict plan, snapshot, schema-downgrade
  refusal). New `/api/backup/*` endpoints (origin-validated, optional
  `NANOCLAW_BACKUP_TOKEN` shared secret). See `API.md` and ADR 0024.

### Fixed

- **Backup collection on live hosts** — agent group folders are dominated by
  working data (repos/projects up to 6.8 GB per group), transient dirs
  (`.pnpm-store` ~930 MB), and build caches; backups are now configuration-only
  (working data, transient dirs, symlinks, and files over 10 MiB excluded).
  Broken container-internal symlinks no longer abort backups.
- **Restore script on the live host** — the backend container now runs as the
  host user (`NANOCLAW_UID`/`NANOCLAW_GID`) so `backups/` is operator-owned;
  the script probes for a node that can load the checkout's `better-sqlite3`
  (nvm-managed Node vs system Node ABI mismatch).

### Changed

- **Frontend dependency batch** — react/react-dom 19.3.0, vite 8.3.0, vitest 5.0.1, oxlint 1.83.0, lucide-react 1.47.0, @types/node 26.6.2, @types/react 19.3.0, @types/react-dom 19.3.0, @heroui/react 3.2.6, @heroui/styles 3.2.6 (all nine dependabot PRs merged; react/react-dom bumped together to keep versions matched).
- **Node 22.23.2** — the frontend toolchain now requires Node 22.23.2 (vitest 5 requires Node ≥ 22.12). Updated CI, security workflow, Dockerfile, install script, and docs.
- **GitHub discoverability** — rewritten repo description (keyword-rich, current product), audience-bearing topics (observability, monitoring, real-time, websocket-server, dashboard, visualization), and a custom 1280×640 social preview banner (`docs/social-preview.png`).

## [1.3.1] — 2026-09-05

### Added

- **Config-browser file context** — the instance-details file browser now shows a role badge + description for the selected file (derived from its path: standing instructions, memory map/doctrine, composed CLAUDE.md, skills, projects, etc.) and parses OKF YAML frontmatter (`title`/`type`/`description`/`tags`) from memory concept files. Top-level folders are labeled with their canonical concepts — `groups` → **Agents**, `container` → **Shared runtime**, `root` → **Install root** — with a wrapping description subtitle.
- **Main agent group surfaced** — the human-facing agent (e.g. Marvin) is identified via the sticky `humanAgentId` and mapped to its config folder (`agent_groups.folder`, now included per agent in `instance_info`). The Agents folder expands by default and the main agent's folder is sorted to the top with a **Main** badge.
- **Resource sparkline strip** — the bottom metrics bar (messages/errors already on the main dashboard, dead token-buffer/time-to-reset placeholders) is replaced with a slim strip of CPU/memory/disk sparklines fed by the periodic `instance_info` events (accumulated in the reducer, ~30 min window), plus host details. Frees vertical space for the config browser.

### Fixed

- **CPU indicator pegged at 100%** — the real source computed CPU from `os.getloadavg()` (a host-global run-queue length, not utilization), which maxed out on the busy host. Now computed from `/proc/stat` jiffie deltas between polls (the `top` method).

### Changed

- **Docs audit cleanup** — README/ARCHITECTURE updated for the sparkline strip and `meta` schema field; API.md documents the `folder` field on `instance_info` agents; ADR 0021 amended for the post-feedback changes.

## [1.3.0] — 2026-09-05

### Added

- **Nanoclaw Instance details screen** — click the liveness indicator in the top-right of the status bar to open a full-screen overlay:
  - **Instance details row** — single line with version, live uptime, CPU, and memory/disk usage bars.
  - **Browse configuration** — collapsible folder tree (agent → projects/sub-divisions) over the user/group configuration markdown files; folders start collapsed and expand on click. Mock mode shows synthetic files; real mode reads the nanoclaw install root (`groups/<folder>/instructions.prepend.md`, `memory/`, `projects/`, `container/CLAUDE.md`, `container/skills/`) via the existing read-only mount. File contents load on demand via a new `GET /api/config/file` endpoint.
  - **Metrics bar** — messages/errors totals, token buffer (used/limit with progress), live time-to-reset countdown, and host details (hostname, platform, Python version, container).
  - Updates in real time over the existing WebSocket stream; uptime and time-to-reset tick locally every second.
- **Telemetry schema 0.3.0** — two new periodic snapshot event types: `instance_info` (details + metrics in `payload.meta.instance`) and `config_snapshot` (config folder tree with file metadata only in `payload.meta.groups`), emitted by both the mock (~10/40 ticks) and real nanoclaw (~15/60 ticks, plus once on connect) sources.
- **`GET /api/config/file` endpoint** — serves individual config file contents on demand (origin-validated, path-traversal-safe, `.md`-only, 20 KB cap), proxied through nginx.

## [1.2.0] — 2026-08-24

### Added

- **V3 "Live Orchestration" wallboard** — complete visual redesign for a widescreen 1080p wall display:
  - **Left-to-right hierarchical tree graph** — orchestrator at root, agents as children, sub-agents nested (derived from the `a2aEdges` graph via BFS when the topology has no explicit tree).
  - **Human node** — a distinct node anchored above the human-facing agent (e.g. marvin); only real human channels (whatsapp/matrix/etc.) route to it, internal `channel:agent` routes to the orchestrator.
  - **Per-agent tool history** — active tool first (color-coded round icon to the right of the blob), previously-used tools ghosted to the right.
  - **Live activity feed** — simplified conversation stream (messages + tool calls); signalling-only cards dropped, repeated tool activity collapsed with a count.
  - **Compact agent roster** — one-line chips that auto-hide when idle.
  - **Agent drill-down** — click any agent to inspect state, model, current tool, skills, and recent activity.
  - **Status strip** — orchestrator, connection, active/error/stuck/pending counts at a glance.
  - Colorful showcase styling: ambient gradient, color-coded pulses that follow the static edge path, glowing active nodes.
- **V2 frontend rearchitecture** — design tokens single-sourced in `index.css`, pure `eventReducer` store, componentized tree renderer, Vitest suite (47 tests).
- **Mock sub-agent hierarchy** — route-planner + 2 sub-agents in the mock source to demonstrate the tree.

### Changed

- Replaced the orbit/star canvas with the left-to-right tree graph.
- Bumped dependencies: fastapi 0.141.1, uvicorn 0.52.3, pydantic-settings 2.15.0, orjson 3.12.0, vite 8.2.2, lucide-react 1.33.0, oxlint 1.79.0, and others.

### Fixed

- **High-severity nanoid vulnerability** — bumped vite to pull nanoid 3.3.18 (`npm audit` now 0 vulnerabilities).
- **Flaky backend test** — the mock source could emit an idle `agent_status` before the first question.
- **Activity feed noise** — dropped signalling-only cards and collapsed repeated tool events.
- **Human node routing** — internal `channel:agent` no longer draws to the Human node.

## [1.1.0] — 2026-08-02

### Added

- **Realistic mock telemetry** — agent-specific task pools with realistic summaries and responses, agent-to-agent conversations (architect→coder, researcher→editor, etc.), varied agent states (idle/running/error), and realistic error messages. (#24649b8)
- **Error count tracking** — per-agent error counter in `AgentSnapshot`, displayed as a badge in the agent grid. (#9754e4d)
- **Pulsing liveness dot** — green dot pulses in agent grid when agent is both running and alive. (#9754e4d)
- **Event ring buffer** — backend retains recent events and flushes them to newly connected WebSocket clients so the dashboard populates immediately on connect. (#a4038d2)
- **Agent decay and auto-removal** — agents that haven't sent events in 60 seconds fade out and are removed from the orbit canvas. (#575990b)
- **Multi-toggle event type filter** — EventFeed checkboxes to show/hide specific event types (question, response, agent_status, etc.). (#422cf5a)
- **Comprehensive dashboard UI/UX improvements** — refined layout, spacing, typography, and responsive behavior across all panels. (#67abbe0)
- **Self-contained Opencode configuration** — portable `.opencode/` directory with subagents, slash commands, and embedded skills for AI-assisted development. (#faa337c)
- **Official brand greens** — WhatsApp (#25D366) and Matrix/Element (#0DBD8B) colors for channel nodes. (#5963454)

### Changed

- **Agent grid card layout** — split crowded single-line header into two lines: line 1 (pulsing liveness dot + name | error count + message count), line 2 (model/provider + state + pending approvals). (#9754e4d)
- **Tool arc replaced with badge** — removed dotted tool indicator rings around agent nodes; replaced with a small colored circle + white tool category icon below the agent label when a tool is active. (#e7885f5, #000ac51)
- **Liveness dot replaced with ring** — removed bottom-right liveness dot on canvas nodes; replaced with a dashed inner circle only when stale (amber) or dead (red), hidden when alive. (#e7885f5)
- **Skills dots removed** — removed the row of small dots below agent labels on the canvas. (#24649b8)
- **Chat bubble font** — added explicit `font-family: var(--sans)` to fix serif fallback in SVG `foreignObject`. (#e7885f5)
- **Agent entry collapsed to single line** — compact agent representation in the grid header. (#a89d692)

### Fixed

- **Liveness dot not visible** — added `background` alongside `fill` so the dot renders on HTML `<span>` elements (not just SVG). (#1044732)
- **Tool icon not centered** — added centering offset to tool badge icon. (#24649b8)
- **Tool badge pill layout** — compact pill layout for tool category badges. (#8733b8f)
- **Orbit node and agent grid badge colors** — aligned colors by hashing clean entity keys and pinning standard agent colors. (#b1dbd69)
- **AgentGrid opacity** — restored full opacity and use receipt timestamp for `lastUpdated`. (#6667439)
- **Friendly agent names from nanoclaw** — resolve friendly names from `container_configs` and preserve them in the frontend. (#abb784d)
- **Liveness ring size** — enlarged to sit just inside the agent circle. (#ed70682)
- **Default provider/model** — handle null values in `container_configs`. (#7e19c76)
- **Provider/model leaking between agents** — stop cross-agent contamination in snapshots. (#936c94d)
- **Pulsing ring** — keep active until agent responds. (#0c8fecc)
- **Event buffer noise** — stop filling buffer with filtered noise, increase history depth. (#22b2be3)
- **Timestamp normalization** — handle mixed ISO/SQLite timestamp formats in `_fetch_rows`. (#245c599)
- **Stale tool arc** — clear when tool completes. (#a7ef5c4)
- **Pulsing activity ring** — restore for running agents. (#a2ee23e)
- **Outbound message filtering** — stop filtering outbound messages as noise in nanoclaw source. (#f21bee0)
- **Security governance remediations** — audit findings addressed. (#5cb7ac4)

### Chores

- Bump oxlint from 1.75.0 to 1.76.0. (#7a77739)
- Bump fastapi from 0.140.0 to 0.140.6. (#9406fb6)
- Remove dead code and tighten test coverage. (#4be6b29)

### Documentation

- Architecture docs updated for mock telemetry, FlowCanvas features, and event history default. (#24649b8)
- Screenshot replaced. (#24649b8)
- Portable Opencode setup documented in README and Project Structure. (#9b03cd5)
- Opencode instructions pointed to self-contained config. (#9a00259)
- Complete documentation audit for human and agentic alignment. (#688a915)
- Documentation audit and update for current codebase state. (#bacfd12)
- Dashboard screenshot updated to latest version. (#47cb2ef)

## [1.0.0] — 2026-07-27

### Added

- **Live agent ops data pipeline** — backend reads 6 additional operational tables from Nanoclaw databases (`container_configs`, `container_state`, `processing_ack`, `delivered`, `pending_approvals`, `messaging_group_agents`, `agent_destinations`) plus `.heartbeat` file for container liveness. Adds 4 new event types (`activity_update`, `delivery_update`, `approval_pending`, `topology_snapshot`) and 12 new payload fields. (#7e1ffe7)
- **Tool indicator rings on orbit canvas** — color-coded arcs (executing=red, reading=blue, writing=amber, network=cyan, thinking=purple) show real-time tool activity per agent. (#b231ccc)
- **Liveness dots** — green/alive, yellow/stale, red/dead indicators on canvas nodes and agent cards. (#b231ccc, #f368a48)
- **Skills dots** — small dots below agent labels on canvas showing loaded skill count. (#b231ccc)
- **Hover tooltips on canvas** — agent name, state, current tool, uptime on hover. (#b231ccc)
- **Click-to-filter on canvas** — click an agent to highlight its edges and dim others. (#b231ccc)
- **Agent activity line in grid** — shows current tool name, elapsed time, and last summary for active agents. (#f368a48)
- **Model/provider badges** — per-agent chip showing provider/model (e.g., `claude/sonnet`). (#f368a48)
- **Delivery status indicators** — delivery_update events with delivered/failed/pending icons in event feed. (#f368a48)
- **Approval pending tracking** — approval_pending events with action badges in event feed and agent cards. (#f368a48)
- **Topology snapshots** — routing graph with channel nodes on outer ring and agent-to-agent edges. (#7e1ffe7)
- **Chat bubbles on orbit canvas** — transient bubbles showing question/response summaries near the target agent, auto-dismiss after 5 seconds. (#feadb47)
- **Agent activity rings** — pulsing rings around agents on the canvas during activity. (#e5cdf7c)
- **Orchestrator busy ring** — amber ring around the orchestrator node when agents are in flight. (#5cd0ce7)
- **Color-coded agent name chips and event type badges** — each agent and event type gets a deterministic color. (#d4b8925)
- **TO/FR tracking in agent cards** — per-agent lists of outbound targets and inbound sources with color-coded blobs. (#fc61ba9)
- **Event type prefix and direction arrows** in agent cards. (#fc61ba9)
- **Nanoclaw telemetry integration** — read-only tail of Nanoclaw SQLite databases for live production data. (#bfeeb1c)
- **Docker Compose deployment** — one-command stack with nginx proxy for same-origin WebSocket. (#40970f7)
- **Install script** — `scripts/install_dashboard.sh` for one-shot provisioning. (#6259a2e)
- **CI security scanning** — `pip-audit`, `npm audit`, and TruffleHog secret scanning in GitHub Actions. (#8307e23)
- **Dependabot** — automated weekly dependency updates for npm and pip. (#d957648)
- **GitHub Wiki sync** — `scripts/sync_wiki.sh` mirrors `docs/` to the project wiki. (#5d914f5)
- **CSP headers** — Content Security Policy on backend responses. (#8307e23)
- **Threat model** — STRIDE analysis for WebSocket + Nanoclaw filesystem surface. (#8307e23)

### Changed

- **UI redesign** — pure black background, purple accent orbit, compact hero with side-by-side right panels, full-width 1080p layout. (#89fc4c3, #4989be9, #5cf236b, #38bb555)
- **Migrated to HeroUI v3 + Tailwind CSS v4** — replaced custom components with HeroUI Card/Chip/Typography. (#70d5d1b)
- **Agent graph visual redesign** — Lucide SVG icons, white borders, dashed edges, circumference-based line routing. (#cc7a22f, #d7df664)
- **Chat bubble styling** — matched to agent circle border style, 80% size, reduced transparency, larger fonts. (#2e5bf3f, #261b5f1, #3c7b986, #ae9fc47)
- **Agent cards simplified** — removed activity/last-event line, moved liveness dot after name for left-alignment. (#4a2111a)
- **Event feed filtered** — `delivery_update` and `activity_update` events removed from display (internal bookkeeping, not user-facing). (#4a6d631, #b73ffea)
- **Chat bubbles restricted** — only `question` and `response` events spawn bubbles; system messages filtered out. (#0f15f4e)
- **Dashboard title** — updated to "NanoClaw Live Traffic". (#f9bfc93)
- **Canvas layout** — fills available vertical space, increased channel node orbit spacing, moved agent icon and skills dots below label. (#a165662, #3fa8c1f, #898d1fd)
- **Mock telemetry** — aligned agent names with model/skills maps, emits all new event types for frontend dev without Nanoclaw. (#e99f014)
- **Schema version** — bumped from `0.1.0` to `0.2.0`. (#7e1ffe7)

### Fixed

- **Agent card blob colors** — TO/FR/RESPONSE blobs now color by referenced agent, not the source agent. (#7e576fc)
- **Canvas tool arc animation** — uses `stroke-dashoffset` for smooth growth instead of abrupt jumps. (#24dddd2)
- **Backend agent_state** — set to `IDLE` on response events. (#990ba38)
- **Nanoclaw source startup** — emits initial `agent_status` events so frontend sees agents immediately. (#065b755)
- **Nanoclaw poll loop** — initial events moved into poll loop so clients receive them on connect. (#506eb8c)
- **UnboundLocalError** — fixed `container_status` variable in `_collect_activity_events`. (#42acde9)
- **SQLite row access** — converted `sqlite3.Row` to dict for `.get()` compatibility. (#56576be)
- **Approval dedup** — deduplicate approval events with time cutoff. (#55402f2)
- **CLI noise filtering** — also filter CLI noise from `approval_pending` events. (#e91a6d5)
- **Chat bubble filtering** — only show bubbles for question/response events. (#0f15f4e)
- **Agent icon lookup** — robust matching via nodeId + label, keyword-based semantic matching. (#8a8786e, #b71e1f0)
- **Logging** — `setup_logging()` called once at module level instead of on every `get_logger()` call. (#e95bf59)
- **CI** — updated TruffleHog action from `@v3` to `@main`. (#fe3b6e0)
- **Docker builds** — fixed rolldown and lightningcss Linux bindings for frontend image. (#b07e79c, #356bdab, #6d788e7)
- **Nanoclaw tailer** — fixed SQLite row access patterns. (#8e60ad2)

### Security

- **CI scanning pipeline** — `pip-audit` for Python deps, `npm audit` for Node deps, TruffleHog for secrets. (#8307e23)
- **CSP headers** — Content Security Policy added to backend responses. (#8307e23)
- **Audit findings addressed** — security fixes applied before live-agent-ops merge. (#e7d06b4)

### Removed

- **Channel nodes from canvas** — outer-ring channel nodes removed to reduce visual density. (#9c65593)
- **Capability highlight chips** — removed from masthead. (#0ae5eb6)
- **Now-streaming chip** — removed from masthead. (#fb2ab26)
- **Activity/last-event line from agent cards** — second line showing current tool or last event type removed. (#4a2111a)

### Documentation

- Architecture docs updated for live agent ops data pipeline. (#91e1d4e)
- Decision log (ADR 0007) for live agent ops feature. (#91e1d4e)
- README schema and agent grid description synced to current codebase. (#ce42308)
- Screenshots updated throughout to reflect UI evolution. (multiple commits)
- AGENTS.md consolidated with universal agent rules. (#ae473c1)
- THIRD_PARTY.md maintained with every dependency change.

## [0.9-prerelease] — 2026-07-26

Initial scaffold with FastAPI backend, Vite + React + TypeScript frontend, mock telemetry source, WebSocket transport, orbit canvas visualization, agent grid, event feed, debug panel, Docker Compose deployment, and CI security scanning.

[1.1.0]: https://github.com/niels-emmer/nanoclaw-dashboard/releases/tag/v1.1.0
[1.0.0]: https://github.com/niels-emmer/nanoclaw-dashboard/releases/tag/v1.0.0
[0.9-prerelease]: https://github.com/niels-emmer/nanoclaw-dashboard/releases/tag/v0.9-prerelease
