# Decision Log

Document architectural decisions here (lightweight ADRs). Each entry cites rationale + governance alignment.

## 0001 – Dual-stack scaffold with FastAPI + SPA
- **Status**: Accepted (2026-07-25)
- **Context**: Dashboard must stream orchestrator/sub-agent telemetry in real time and render a flow-chart visualization on a 1080p display.
- **Decision**: Build two top-level packages: `/backend` (FastAPI + WebSocket/SSE) and `/frontend` (modern SPA, e.g., Vite + React + TS). Backend emits canonical events consumed by the frontend via a single `/events` stream. Mock telemetry source exists until nanoclaw feed is available.
- **Consequences**:
  - Enables isolated development/testing per stack while sharing an agreed schema.
  - Requires shared validation library or generated types to avoid drift.
  - CI must run backend + frontend pipelines plus schema contract tests.

## 0002 – Enforce governance charter
- **Status**: Accepted
- **Context**: Owner mandated adoption of a governance charter across all repos.
- **Decision**: Threat modeling, documentation set, dependency pinning, SBOMs, and ADR logging are mandatory.
- **Consequences**:
  - Contributors must update this log for material changes (dependencies, data models, protocols).
  - CI pipeline must include security scans and SBOM generation before releases.

## 0003 – WebSocket transport with mock telemetry source
- **Status**: Accepted (2026-07-25)
- **Context**: Need a real-time, bidirectional-capable channel to broadcast orchestrator telemetry, even before the real nanoclaw feed is wired.
- **Decision**: Use FastAPI WebSockets at `/ws/events` backed by `EventHub` with a pluggable `TelemetrySource` interface. Ship with `MockTelemetrySource` that emits alternating question/response pairs to unblock UI work.
- **Consequences**:
  - Threat model captured in `docs/threat-models/2026-07-25.md`; revisit once real feed introduces authentication requirements.
  - Frontend connects via `ws://` in dev; production deployments must terminate TLS at the edge.
  - `EventHub` limits concurrent clients to avoid DoS but needs per-IP throttling before internet exposure.

## 0004 – Vite + React visualization stack with SVG orbit renderer
- **Status**: Accepted (2026-07-25)
- **Context**: UI must animate directional question/response edges, keep orchestrator centered, and run smoothly on 1080p displays.
- **Decision**: Build the SPA with Vite 8 + React 19 + TypeScript, using a custom SVG-based orbit layout (`FlowCanvas`). Node 20.19.0 is the supported runtime to satisfy Vite/Rolldown engine constraints.
- **Consequences**:
  - Frontend hook (`useEventStream`) owns connection/retry logic; any stateful additions should extend this hook rather than reimplement WebSocket wiring.
  - Layout + color tokens live in `src/index.css` / `App.css`; keep them cohesive when extending the design.
  - Document Node requirement in README and ensure CI uses the same version.

## 0005 – Containerized deployment via Docker Compose
- **Status**: Accepted (2026-07-25)
- **Context**: Operators requested an easier way to run the dashboard on nanoclaw hosts without managing Python/Node manually.
- **Decision**: Provide a Docker-based workflow: `backend/Dockerfile` (Python 3.11 slim + uvicorn), `frontend/Dockerfile` (Node 20.19.0 build → nginx runtime), `frontend/nginx.conf` (proxies `/ws/` to backend), `.env` for defaults, and `docker-compose.yml` to orchestrate both services.
- **Consequences**:
  - Browser clients talk to the frontend container, which serves static assets and forwards WebSocket traffic to `backend:8000`, keeping URLs same-origin.
  - Future backend/ frontend env changes must be reflected in `.env` and Compose definitions.
  - CI should eventually add `docker compose build` smoke tests to ensure container images stay healthy.

## 0006 – Read-only Nanoclaw telemetry tailer
- **Status**: Accepted (2026-07-25)
- **Context**: The dashboard needs to display real orchestrator/sub-agent activity from the host Nanoclaw instance without adding a new RPC surface.
- **Decision**: Implement `NanoclawTelemetrySource`, which mounts the Nanoclaw checkout read-only, reads agent/session metadata from `data/v2.db`, and tails each session’s `inbound.db`/`outbound.db` pair for new rows. Events are emitted over the existing `/ws/events` channel, preserving the canonical schema.
- **Consequences**:
  - Requires operators to opt in via `NANOCLAW_ENABLED=true` and provide a bind mount; when absent the backend automatically falls back to the synthetic generator.
  - Only read operations occur; no code writes to the Nanoclaw data folder, reducing risk of corrupting the host install.
  - Threat model remains focused on the WebSocket surface; if future versions add authenticated RPCs, update the model and ADR.

## 0007 – Live agent ops: tool state, liveness, delivery, topology
- **Status**: Accepted (2026-07-27)
- **Context**: The dashboard showed only question/response message flow. Operators needed visibility into what agents are doing right now (current tool, elapsed time), whether containers are alive, whether messages were delivered, pending admin approvals, and the routing topology.
- **Decision**: Extend `NanoclawTelemetrySource` to read 6 additional operational tables (`container_configs`, `container_state`, `processing_ack`, `delivered`, `pending_approvals`, `messaging_group_agents`, `agent_destinations`) plus the `.heartbeat` file. Add 4 new event types (`activity_update`, `delivery_update`, `approval_pending`, `topology_snapshot`) and 12 new payload fields. On the frontend, replace the generic pulse ring with a color-coded tool indicator arc, add liveness dots, skills dots, channel nodes on an outer ring, agent-to-agent edges, hover tooltips, click-to-filter, and a health summary in the header.
- **Consequences**:
  - Backend now reads 10+ tables across 3 databases; schema drift in nanoclaw is handled gracefully (missing columns return None, missing tables return empty).
  - Mock telemetry source updated to emit all new event types so frontend dev works without nanoclaw.
  - Canvas visual density increased but all additions replace or augment existing elements (no new panels).
  - Token usage/cost data is not available from nanoclaw's DB schema — would require upstream changes.
  - Bumped `schema_version` from `0.1.0` to `0.2.0`.

## 0008 – WebSocket event ring buffer
- **Status**: Accepted (2026-07-29)
- **Context**: On page refresh or client connect, the dashboard started empty and waited for live events to arrive. Operators needed immediate historical context without adding a separate REST fetching step.
- **Decision**: Implement a bounded ring buffer (`deque(maxlen=event_buffer_size)`) inside `EventHub`. Every broadcast event is stored in the buffer. Upon client WebSocket registration, `EventHub` flushes the buffered events to the new client before live streaming begins.
- **Consequences**:
  - Eliminates initial empty state on dashboard refresh; dashboard populates instantly.
  - Configured via `NANOCLAW_EVENT_BUFFER_SIZE` (default 100, max 1000). Memory impact is negligible (~50 KB for 100 events).
  - Works identically for mock and real Nanoclaw telemetry sources without frontend contract changes.

## 0009 – Canvas agent decay & brand color system
- **Status**: Accepted (2026-07-29)
- **Context**: As dozens of agents accumulate on the orbit canvas over long runs, the canvas becomes visually cluttered. Also, entity badges and orbit nodes needed consistent brand colors across canvas and grid.
- **Decision**: Implement linear opacity decay on `FlowCanvas` based on `agent.lastUpdated` (`VITE_AGENT_SOLID_MINUTES` = 10m solid, `VITE_AGENT_FADE_MINUTES` = 60m linear fade, auto-removed from layout at 70m). Any new event resets `lastUpdated` to `Date.now()`. Implement brand-pinned colors for channels (`whatsapp`: `#25D366`, `matrix`/`element`: `#0DBD8B`, `slack`: `#e01e5a`, `discord`: `#5865f2`, `telegram`: `#229ed9`) and sub-agents, with normalized string key hashing for unpinned agents.
- **Consequences**:
  - Orbit canvas remains clean and readable on 1080p displays during extended operations.
  - Agent color blobs in the AgentGrid match orbit canvas nodes 100% deterministically.
  - Decay timeouts are configurable via frontend environment variables.

## 0010 – Dashboard UI/UX improvements (2026-07-31)
- **Status**: Merged (PR #21)
- **Context**: The dashboard needed better live traffic visibility, 1080p readability, and reduced visual noise for always-on multi-agent monitoring.
- **Decision**: Comprehensive frontend overhaul across 4 phases: critical UX fixes (EventFeed filtering, chat bubble collision avoidance), layout rebalancing (AgentGrid/EventFeed ratio, masthead simplification), animation tuning (reduced motion support, grid opacity), and architecture improvements (Error Boundary, Debug Panel, SVG accessibility).
- **Consequences**:
  - EventFeed now shows `activity_update` events with type filter bar and delivery toggle
  - Chat bubbles use collision avoidance with dashed connector lines to agent nodes
  - AgentGrid uses border separators instead of Card wrappers for tighter spacing
  - Agent decay tuned to 15m solid / 90m fade (from 10m/60m)
  - Full `prefers-reduced-motion` support added
  - Error Boundary wraps entire app with fallback UI

## 0011 – Node version lockfile discipline (2026-07-31)
- **Status**: Active
- **Context**: CI uses Node 20.19.0 but local dev used Node 24.12.0. Different Node versions resolve different optional dependencies (`@emnapi/*`), causing `npm ci` failures in CI.
- **Decision**: Always regenerate `package-lock.json` with the CI's Node version (20.19.0 from `.tools/node/bin/npm`).
- **Consequences**:
  - Lockfile must be generated with Node 20.19.0 to match CI
  - Local dev can use any Node version, but lockfile updates require the pinned version

## 0012 – `.env` git tracking removal (2026-07-30)
- **Status**: Active
- **Context**: `.env` was tracked in git history until commit `5cb7ac4` where it was removed with `git rm --cached .env`. Remote machines (nanoclaw host) still see it as tracked.
- **Decision**: `.env` is now in `.gitignore` and untracked. Users with existing clones must run `git rm --cached .env` before pulling.
- **Consequences**:
  - New clones use `.env.example` as template
  - Existing clones need `git rm --cached .env` + `mv .env .env.bak` + `git pull` + `mv .env.bak .env` to preserve local values

## 0013 – Agent team expansion and post-completion workflow (2026-08-02)
- **Status**: Accepted
- **Context**: The agent team had gaps: no explicit `@general` config, no dependency research agent, no documentation audit agent. The orchestrator's workflow stopped at handoff without automatic post-completion maintenance, causing docs to drift from code. A free-tier model was nearly selected for the explorer agent, revealing a governance gap.
- **Decision**: 
  - Added 3 new subagents: `@general` (multi-step tasks, edit: ask), `@scout` (dependency/CVE research, read-only), `@docs` (documentation audit, read-only)
  - Added color configs to all agents for UI scannability
  - Bumped `subagent_depth` from 2 to 3 for deeper delegation chains
  - Bumped `github` steps from 40 to 50, added `steps: 25` to reviewer
  - Added post-completion maintenance step (step 8) to orchestrator workflow: auto-audits docs, updates README, syncs governance, records decisions after every milestone
  - Added explicit "no free-tier models" rule to governance skill, OPENCODE_WORKFLOW.md, AGENTS.md, and orchestrator rules
  - Consolidated duplicate mandatory startup instructions (removed from orchestrator.md, kept in .opencode/AGENTS.md)
- **Consequences**:
  - Docs stay in sync with code automatically after each milestone
  - Governance gaps are captured and baked into docs immediately
  - Free-tier model prohibition is enforced at 4 independent layers
  - New contributors get a richer agent team out of the box
  - R7 resolved: explorer uses `opencode/gpt-5.4-nano` — a lighter, zero-retention Zen-hosted model suitable for read-only file searches

## 0014 – OpenCode config consolidation: global vs repo split (2026-08-02)
- **Status**: Accepted
- **Context**: OpenCode config was duplicated across global (`~/.config/opencode/`) and repo (`.opencode/`). The 16 universal coding rules existed in 3 places. Skills, agents, and commands were duplicated with subtle divergences. The decision-log target path differed between global (`docs/decision-log.md`) and repo (`docs/DECISIONS.md`). The global config used deprecated singular directory names (`agent/`, `command/`, `skill/`).
- **Decision**:
  - Renamed `docs/DECISIONS.md` → `docs/decision-log.md` (align with global convention)
  - Moved universal 16 coding rules to global `~/.config/opencode/AGENTS.md` only; removed from repo root `AGENTS.md` and `.opencode/AGENTS.md`
  - Moved generic agents (explorer, github, reviewer, security-auditor) to global `agents/` only
  - Moved generic commands (handoff, plan) to global `commands/` only
  - Moved universal skills (code-standards, test-patterns, etc.) to global `skills/` only; kept project-modified `governance` skill in repo
  - Renamed global directories to plural (`agents/`, `commands/`, `skills/`)
  - Consolidated global config variants: promoted `.clean` profile to active `opencode.json`, removed `.omo` (oh-my-openagent) and `.jsonc`
  - Updated wiki sync script to map `decision-log.md` → `Decision-Log.md`
- **Consequences**:
  - Universal rules live once in global — every project inherits them
  - Repo is self-contained for project-specific behavior (orchestrator, start/release commands, governance skill)
  - New projects in empty folders inherit global agents, commands, and skills automatically
  - No duplicated config to maintain across global and repo
  - Wiki page renamed from `Decisions` to `Decision-Log`

## 0015 – V2 frontend rearchitecture (2026-08-24)
- **Status**: Accepted
- **Context**: The frontend works but is hard to extend: `FlowCanvas` is a 600-line monolith, `useEventStream` mixes WebSocket ingest with state derivation, design tokens are split across `index.css` and HeroUI's theme, and there is zero frontend test coverage. A v2 is planned to make the codebase maintainable and testable without changing the visual identity or the telemetry contract.
- **Decision**: Rebuild the frontend architecture in six phases: (1) dead-code cleanup + polish, (2) consolidate design tokens into one explicit layer, (3) extract pure derivation logic out of `useEventStream` into a testable reducer, (4) decompose `FlowCanvas` into focused components, (5) add Vitest coverage for pure logic, (6) verify + update docs. Full plan in `docs/v2-plan.md`.
- **Consequences**:
  - No backend or schema changes; `schema_version` stays `0.2.0`.
  - Frontend becomes testable and cheaper to extend for v3+ features (drill-downs, timelines, sparklines).
  - Vitest + `@testing-library/react` added as dev-only dependencies; `THIRD_PARTY.md` updated accordingly.
  - Visual identity preserved; verified against `docs/screenshot.png` after token consolidation and canvas decomposition.
  - **Completed 2026-08-24**: all six phases merged. `FlowCanvas` decomposed into `canvas/` sub-components; derivation moved to a pure `eventReducer`; design tokens single-sourced in `index.css`; Vitest suite added (26 tests) with a `test-frontend` CI job. Also fixed a pre-existing flaky backend test (`test_mock_source_generates_question_and_response`) that assumed the first mock event was always a question.

## 0016 – V3 live orchestration wallboard (2026-08-24)
- **Status**: Accepted
- **Context**: The v2 dashboard worked but was not suited to its real use case: a widescreen 1080p wall display (TV via HDMI, Firefox) whose purpose is to show "what's happening right now" for a multi-agent framework demo. Pain points: the orbit/star canvas was mostly empty and misrepresented the actual tree/spoke communication; the tool indicator was illegible; the agents panel was 25% static; and the most active element (the event feed) was the smallest.
- **Decision**: Overhaul the UI into a four-zone "live orchestration" wallboard: a left-to-right hierarchical tree graph (orchestrator root, sub-agents nested), a promoted live activity feed, a compact auto-hiding agent roster, a click-to-expand agent detail panel, and a top status strip with error/stuck/pending alerts. Colorful showcase styling (ambient gradient, color-coded pulses, glowing active nodes, per-agent tool history). Backend mock source extended with `route-planner` + 2 sub-agents and a `tree` field in the topology snapshot to drive the hierarchy.
- **Consequences**:
  - The tree layout reflects the real shallow hierarchy (orchestrator → agents → one sublevel) instead of a forced star.
  - Tool visibility improved: active tool first, previously-used tools ghosted to the right, color-coded by category.
  - The layout is tuned for widescreen 1080p; smaller windows degrade gracefully via responsive CSS.
  - Backend schema unchanged (`schema_version` stays `0.2.0`); the `tree` field is additive metadata in the topology snapshot.
  - Frontend remains testable: `computeTreeLayout` is pure and covered by non-overlap + hierarchy tests.

## 0017 – Live-debugging & deployment workflow (2026-08-24)
- **Status**: Accepted
- **Context**: The dashboard's real use case is a widescreen 1080p wall display on a live nanoclaw host. Iterating on the UI requires a tight loop so the user can inspect each change on the live box.
- **Decision**: Adopt a **fix → validate → push → deploy** loop. Validate with `pytest` + `npm run lint && npm run build && npm test`; commit with `[ai]` attribution; push to `main`; deploy on the host (host name/IP/folder are private — stored in the orchestrator's memory, not in this public repo) via `git pull origin main && docker compose up --build -d`.
- **Consequences**:
  - The host runs `NANOCLAW_ENABLED=true` (real data), so the tree renders the real agent hierarchy and channel traffic.
  - Only real human channels (whatsapp/matrix/etc.) route to the Human node; internal `channel:agent` routes to the orchestrator.
  - Documented in `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/OPENCODE_WORKFLOW.md`, and `README.md`.

## 0018 – V3 live-debugging refinements: hierarchy, human node, channel routing (2026-08-24)
- **Status**: Accepted
- **Context**: Live debugging on the nanoclaw host surfaced behaviors not covered by ADR 0016: the real topology emits no `tree`, so sub-agents rendered flat under the orchestrator; agent-to-agent traffic (`channel:agent`) was being drawn to the Human node; and the activity feed was noisy with signalling-only cards and repeated tool events.
- **Decision**:
  - Derive the tree hierarchy from `a2aEdges` via BFS from the orchestrator when no explicit `tree` is provided (agents that talk to the orchestrator are direct children; agents that only talk to a non-orchestrator agent become its sub-agents).
  - Make the human-facing agent sticky: set once from a real human channel (whatsapp/matrix/etc.), never moved by `channel:agent` traffic. Only real human channels route to the Human node; `channel:agent` routes to the orchestrator.
  - Reduce activity-feed noise: drop signalling-only `activity_update` cards (no `current_tool`) and collapse consecutive same-agent/same-tool activity into one card with a count.
- **Consequences**:
  - The tree reflects the real shallow hierarchy (orchestrator → agents → one sublevel) even without an explicit `tree` in the topology.
  - The Human node stays anchored above the human-facing agent regardless of agent-to-agent traffic.
  - The activity feed surfaces real signals instead of status noise.
  - All logic is pure and unit-tested (`deriveTreeFromEdges`, `channels`, `buildActivityFeed`).

## 0019 – WebSocket rejection close code + complete OpenAPI spec (2026-08-29)
- **Status**: Accepted
- **Context**: The `/ws/events` handler called `websocket.close(code=4003)` before `accept()`, so Starlette refused the handshake with HTTP 403 and the close code was never delivered — dead code. Separately, the auto-generated OpenAPI spec only covered `/health`; FastAPI omits WebSocket routes, so the service's primary endpoint was undocumented in the spec.
- **Decision**:
  - Accept the WebSocket first, then close with code `4003` for both rejection cases (disallowed origin, max clients reached), making the close code meaningful and machine-readable for clients.
  - Inject the `/ws/events` endpoint into the OpenAPI schema via a custom `app.openapi` override (documented as a `get` with a `101` response and `x-websocket: true`; full protocol in `API.md`).
- **Consequences**:
  - Clients observe a successful handshake followed by close code `4003` instead of HTTP 403; the frontend's generic `onclose` reconnect logic is unaffected.
  - `/openapi.json` now documents both endpoints; `API.md` remains the source of truth for WebSocket protocol details.
  - `schema_version` unchanged (no telemetry schema or transport change).

## 0020 – Live activity feed: timestamp ordering + timezone normalization (2026-09-02)
- **Status**: Accepted
- **Context**: On the live nanoclaw host, the "Live activity" feed (right column) showed a few entries pinned at the top that did not scroll down as new messages arrived, and those entries' timestamps were often in the future. Two root causes: (1) the feed was ordered by **arrival order** (backend emits bursts per poll cycle, so display order was inconsistent with the displayed times), and (2) nanoclaw stores timestamps as **naive local time** in several tables (`messages_out`, `delivered_at`, `status_changed`, `created_at`), which the dashboard treated as UTC — shifting them into the future.
- **Decision**:
  - Frontend: sort the activity feed by **timestamp descending** (newest first) in `buildActivityFeed`, so every entry lands on top and scrolls down as newer messages arrive, independent of backend emission order.
  - Backend: add `_normalize_timestamp()` to `NanoclawTelemetrySource` and apply it to all row-sourced timestamps. Naive values are interpreted as host-local time and converted to UTC; already-UTC ISO values (`messages_in`) are preserved.
- **Consequences**:
  - The feed is now consistently newest-on-top and scrolls down as new messages arrive.
  - Future timestamps no longer appear; naive local times are normalized to UTC before display.
  - `schema_version` unchanged (no telemetry schema or transport change); timestamp semantics are normalized at the source.
  - Covered by new unit tests: `buildActivityFeed` sorting (frontend) and `_normalize_timestamp` (backend).

## 0021 – Instance details screen: instance_info + config_snapshot events (2026-09-05)
- **Status**: Accepted
- **Context**: The wallboard shows live orchestration but nothing about the instance itself. The user asked for a deep-dive screen opened from the top-bar liveness indicator: instance details (version, uptime, resources, skills, models, agents, tools), a browseable view of the user/group configuration markdown files, and a live metrics bar (messages/errors, token buffer, time to reset, host). Nanoclaw has no HTTP API (admin surface is the `ncl` CLI over a Unix socket), so config must be read from the filesystem.
- **Decision**:
  - Add two periodic snapshot event types to the telemetry schema: `instance_info` (details + metrics, JSON-encoded in `payload.meta.instance`) and `config_snapshot` (grouped config files, JSON-encoded in `payload.meta.groups`) — following the existing `topology_snapshot` meta convention. Bump `schema_version` to `0.3.0`.
  - Mock source emits both periodically (~10/40 ticks) with realistic random-walk resources and synthetic markdown config groups (Agents, Skills, Workflow & Governance, Global/User).
  - Real nanoclaw source derives instance info from agent configs/sessions + host readings (`/proc/meminfo`, loadavg, `shutil.disk_usage`, best-effort) and collects config-relevant markdown only — the `groups/` subtree (agent instructions, memory, projects), the `container/` subtree (shared CLAUDE.md, skills, excluding `agent-runner` source), and root-level `*.md` (AGENTS.md, CLAUDE.md) — grouped by directory with the `groups/` prefix stripped from labels. The existing read-only bind mount (`NANOCLAW_HOST_DATA` → `/nanoclaw:ro`) already covers these — no new mount required. (Restricting the glob to config-relevant paths was added after live testing showed the 40-file cap was consumed by the product's own `src/`/`docs/` markdown before reaching the agent configs.)
- **Config browser is metadata-only + on-demand content.** Live testing showed ~425 markdown files across 15 agent groups (marvin = `dm-with-niels`, 100 files) — sending all content periodically was impractical. `config_snapshot` now carries the full folder tree with file metadata only (no content, no cap problem); the frontend fetches individual file contents on demand via a new `GET /api/config/file` endpoint (origin-validated, path-traversal-safe, `.md`-only, 20 KB cap). The browser renders folders collapsed (agent → projects/sub-divisions) and expands on click. Conversation logs are excluded.
  - Frontend: `instance_info`/`config_snapshot` are handled in the pure reducer (excluded from activity history, like `delivery_update`); the liveness indicator in `StatusStrip` becomes a button that opens a full-screen `InstanceDetails` overlay (header with back-to-dashboard, details row, collapsible config browser, resource sparkline strip). Uptime ticks locally every second; missing fields render as "—".
- **Consequences**:
  - The instance details screen updates in real time via the existing WebSocket stream; no new transport.
  - Config browsing works in mock mode (synthetic files) and real mode (actual nanoclaw config markdown); if the real source finds no markdown, the browser shows an empty state rather than breaking.
  - `schema_version` bumped to `0.3.0`; `frontend/src/lib/types.ts` mirrored; `API.md`, `README.md`, and `ARCHITECTURE.md` updated.
  - Covered by new tests: backend mock `instance_info`/`config_snapshot` structure, frontend reducer handling, StatusStrip click, and `InstanceDetails` rendering.
- **Amended 2026-09-05 (post-feedback rounds)**:
  - **Config-browser file context** — each file shows a role badge + description derived from its path (standing instructions, memory map/doctrine, composed CLAUDE.md, skills, projects, etc.) and OKF YAML frontmatter (`title`/`type`/`description`/`tags`) is parsed from memory concept files. Frontend-only (`configFileContext.ts`).
  - **Top-level folder labels** — the tree maps the raw directory names to canonical concepts per the nanoclaw docs: `groups` → **Agents** (one workspace per agent), `container` → **Shared runtime** (base image, agent-runner, skills), `root` → **Install root**, with wrapping descriptions.
  - **Main agent group surfaced** — the human-facing agent (sticky `humanAgentId` from real human channels) is mapped to its config folder via the `agent_groups.folder` column, now included per agent in `instance_info` (`folder` field — additive, no `schema_version` bump). The Agents folder expands by default and the main agent's folder is sorted to the top with a **Main** badge.
  - **Resource sparkline strip** — the bottom metrics bar (messages/errors already on the main dashboard; token-buffer/time-to-reset had no data source) was replaced with CPU/memory/disk sparklines fed by the periodic `instance_info` events (accumulated in the reducer, ~30 min window) plus host details, freeing vertical space for the config browser.
  - **CPU fix** — the real source's `cpuPercent` was computed from `os.getloadavg()` (a host-global run-queue length) and pegged at 100% on the busy host; now computed from `/proc/stat` jiffie deltas between polls (the `top` method).

## 0022 – GitHub discoverability polish: description, topics, social preview (2026-09-21)
- **Status**: Accepted
- **Context**: An organic-traffic audit flagged four repo-level discoverability issues: (1) the repo description ended with a double period and described the retired v2 orbit-canvas design; (2) the `nanoclaw` topic is self-referential with no existing audience; (3) the release feed appeared empty; (4) the OG social preview was GitHub's auto-generated gradient card.
- **Decision**:
  - Rewrote the repo description to describe the current product and target searchable keywords: *"Real-time telemetry dashboard for AI agent orchestrators — live WebSocket event stream, hierarchical tree visualization, and agent activity feed on a single 1080p screen."*
  - Replaced the `nanoclaw` topic with audience-bearing topics: `observability`, `monitoring`, `real-time`, `websocket-server`, `dashboard`, `visualization` (kept `ai-agents`, `fastapi`, `opencode`, `react`, `telemetry`, `typescript`, `web`).
  - Releases: verified already healthy — v1.3.1 latest (2026-09-06), tags pushed, `release.yml` green. No action needed; the audit was stale.
  - Social preview: generated `docs/social-preview.png` (1280×640, GitHub's recommended size) from the dashboard's design tokens (dark gradient, accent blue, pulse colors, Space Grotesk) with a stylized tree-graph motif. GitHub exposes no API for the social preview image, so upload is a one-time manual step via Settings → Social Preview.
- **Consequences**:
  - Repo now surfaces under active topic pages (observability, monitoring, real-time, websocket-server) instead of the self-referential `nanoclaw`.
  - Description is accurate to the current tree-graph product and keyword-rich for search.
  - Social preview requires a manual upload (no API path); the asset is versioned in-repo at `docs/social-preview.png`.
  - No code, schema, or dependency changes; no `schema_version` bump.

## 0023 – Dependabot batch: frontend dependency bumps (2026-09-21)
- **Status**: Accepted
- **Context**: Nine open dependabot PRs accumulated on the frontend. Six were independently green; three were coupled or conflicted and required coordinated handling.
- **Decision**:
  - Merged the six green bumps directly: oxlint 1.80.0→1.82.0, vite 8.2.2→8.3.0, @types/node 26.4.0→26.5.1, @heroui/styles 3.2.2→3.2.5, lucide-react 1.35.0→1.45.0, vitest 4.1.11→5.0.0.
  - React 19.2.8→19.3.0 (#68) and react-dom 19.2.8→19.3.0 (#65) are coupled — react and react-dom must match exactly. Merged react first, then rebased the react-dom branch onto the new main and merged. Both branches were conflict-resolved locally (lockfile regenerated via `npm install --package-lock`) and verified: lint 0 errors, build passes, 83/83 frontend tests pass.
  - @heroui/react 3.2.2→3.2.6 (#64) failed CI with an upstream peer conflict: `@heroui/react@3.2.6` requires peer `react-aria@^3.52.1`, but the old lockfile pinned `@adobe/react-spectrum@3.47.2` → `react-aria@3.50.0`. Fixed by regenerating the lockfile with a fresh resolution — `@adobe/react-spectrum@3.47.5` (latest in the `^3.47.0` range) pulls `react-aria@3.52.1`, satisfying the peer requirement. Verified locally before merge.
- **Consequences**:
  - All nine dependabot PRs merged; `main` is green (backend pytest + frontend lint/build/test all pass in CI).
  - `THIRD_PARTY.md` updated to the new versions (react/react-dom 19.3.0, vite 8.3.0, vitest 5.0.1, oxlint 1.83.0, lucide-react 1.47.0, @types/node 26.6.2, @types/react 19.3.0, @types/react-dom 19.3.0, @heroui/react 3.2.6, @heroui/styles 3.2.6).
  - No telemetry schema or transport change; no `schema_version` bump.
  - Note: the Heroui react-aria peer conflict is upstream (Heroui pins `@react-types/color@3.2.0` while requiring `react-aria@^3.52.1`); the fresh lockfile resolution works today but may recur on future Heroui bumps.

## 0024 – Backup / restore for nanoclaw config (2026-09-21)
- **Status**: Accepted
- **Context**: Operators need to clone a nanoclaw instance (fresh-host restore) and selectively import config (agents, wirings, users, orchestrator rules) into a running one. The dashboard mounts the nanoclaw data folder **read-only by design** (ADR 0006), so the dashboard backend can read state but must never write to it.
- **Decision**:
  - **Backup** runs in the dashboard backend: it reads the read-only mount, collects selected categories into a staging dir, and writes a `.tar.gz` archive plus a self-contained `restore.sh` into a **new writable `backups/` folder** inside the dashboard repo (mounted at `/backups` in Docker; the nanoclaw mount stays `:ro`).
  - **Restore** is executed by the host-side `restore.sh` (the user runs it on the nanoclaw host, where the data is writable and the service can be stopped). The script supports `plan` (dry-run), `restore` (full, stop→replace→restart→health-check), and `import` (partial, stop→apply→restart); it uses the nanoclaw checkout's `better-sqlite3` via an embedded Node helper, snapshots current state before applying, and never restores `data/upgrade-state.json`.
  - **Categories**: `full` (everything incl. raw `v2.db`), `agents` (all or specific ids), `orchestrator` (destinations + message policies + wirings/channels + orchestrator group), `channels`, `users`, `memory`, `tasks`, `env` (`.env`, **passphrase-encrypted** with openssl AES-256-CBC — required, never plaintext), `history` (opt-in session DBs).
  - **Conflict handling**: plan reports create/skip/overwrite/replace per item; default policy is skip-on-collision with an `--overwrite` flag; schema-version downgrade is refused.
  - **Out of scope**: the OneCLI Agent Vault (separate system; restore instructions document reconnecting it) and `~/.config/nanoclaw` allowlists (outside the mount; documented manual step).
  - **Live-validation refinements (2026-09-21, from the production host)**: agent group folders are dominated by working data — `work`/`repos`/`projects`/`conversations` (up to 6.8 GB per group, mostly git clones of remotes), `.pnpm-store` (~930 MB), and build caches (`.next`, `dist`, `build`, `.cache`). The `agents` category therefore backs up **configuration only**: instructions, memory, notes, and files under 10 MiB; working data and transient dirs are excluded (a future opt-in category could include them). The backend container runs as the host user (`NANOCLAW_UID`/`NANOCLAW_GID`) so `backups/` archives + restore scripts are owned by the operator, not root. The restore script probes for a node that can load the checkout's `better-sqlite3` (the nanoclaw service typically runs an nvm-managed Node whose ABI matches the pnpm-store binding; the system `node` often does not).
- **Consequences**:
  - New endpoints under `/api/backup` (status, create, list, download, plan, restore-script), all origin-validated like `/api/config/file`; `GET /status` returns 200 with `enabled: false` in mock mode, the rest return 503. An optional `NANOCLAW_BACKUP_TOKEN` shared secret (sent as `X-Backup-Token`) hardens the surface beyond the origin check.
  - New `NANOCLAW_BACKUP_DIR` setting + `backups/` mount in `docker-compose.yml`; `backups/` is gitignored (may contain encrypted secrets). The backend service runs as the host user via `NANOCLAW_UID`/`NANOCLAW_GID` so the operator can read/run the restore scripts.
  - No new Python/JS dependencies (stdlib + `openssl` binary, already present in `python:3.11-slim`).
  - No telemetry schema or transport change; no `schema_version` bump.
  - Threat model updated for the new read-only endpoints and the host-side restore script (see `docs/threat-models/2026-07-25.md`).

## 0025 – Demo instance: multi-tier mock profile + proxy-network compose override (2026-09-27)
- **Status**: Accepted
- **Context**: The user wants a self-contained demo instance of the dashboard on a VPS — no nanoclaw host — with a realistic multi-tier agent network an engineer would use, coherent demo message content, and the UI reachable only through a reverse proxy. The default mock profile is a flat specialist roster with no human-channel traffic, so the Human node never renders in mock mode.
- **Decision**:
  - **Demo mock profile** (`NANOCLAW_MOCK_PROFILE=demo`, `backend/app/telemetry/demo_profile.py`): `MockTelemetrySource` becomes profile-driven (content dicts moved to instance attributes). The demo profile defines a 3-tier roster — `orchestrator` root → `concierge` (human-facing, whatsapp), `route-planner` → [`route-optimizer`, `route-validator`], `coder` → [`reviewer`, `tester`], plus `architect`/`researcher`/`editor`/`terminal`/`plotter` — with coherent engineering story content and human-channel events (`channel:whatsapp` ↔ `agent:concierge`) that drive the Human node.
  - **Compose override** (`docker-compose.demo.yml`): removes all host port mappings; the frontend joins the external proxy network (reverse-proxy ingress only; network name from `NANOCLAW_PROXY_NETWORK` in the gitignored `.env`) and the backend is reachable only from the frontend over an internal network. **Nothing is exposed on the host.**
  - **Privacy**: the human-facing agent is named `concierge` (a role, not a person). VPS address, folder path, and reverse-proxy network name are host-specific and live only in the gitignored `.env` on the host / orchestrator memory — never in the repo. Deployment steps are documented generically in `docs/DEMO.md`.
- **Consequences**:
  - New `NANOCLAW_MOCK_PROFILE` setting (`default` | `demo`); default behavior unchanged. The demo profile overrides the configured agent roster so the hierarchy is always complete.
  - No new dependencies; no telemetry schema or transport change; no `schema_version` bump.
  - The demo override drops the nanoclaw read-only mount (mock mode needs no data); the backup surface stays available but is not exposed (no host ports).
  - Threat model unchanged: the demo instance exposes no new network surface beyond the reverse-proxy ingress to the frontend (same-origin WS/API proxying as the production compose).

## 0026 – Dependabot batch: backend + frontend dependency consolidation (2026-11-15)
- **Status**: Accepted
- **Context**: Eighteen Dependabot PRs were open against `main` — seven pip bumps (backend) and eleven npm bumps (frontend, two of them overlapping vitest). Merging them one at a time costs n(n−1)/2 rebases and CI runs against a moving `main`, and several are coupled (react/react-dom must match; vitest and @vitest/mocker ship together; jsdom's transitive `undici` collides with an independent `undici` bump).
- **Decision**:
  - **One integration branch, one PR, one gate.** Branched from the verified `origin/main` (`270766a`) rather than local `main`; all bumps applied together, verified as a single tree, then merged once.
  - **Backend** (`backend/requirements.txt`, exact pins per governance): fastapi 0.141.1→0.162.0, uvicorn 0.52.4→0.54.0, pydantic-settings 2.15.0→2.16.2, orjson 3.12.0→3.13.0, python-dotenv 1.2.3→1.2.4, pytest 9.1.1→9.2.0, pytest-asyncio 1.4.0→1.4.1.post1. `structlog` and `httpx` unchanged.
  - **Frontend** (`frontend/package.json`, caret ranges kept per local convention): react + react-dom 19.3.0→19.3.1 (coupled — `react-dom@19.3.1` requires peer `react@^19.3.1`), vite 8.3.0→8.3.4, @vitejs/plugin-react 6.1.1→6.1.2, vitest 5.0.1→5.0.5 (absorbs both #101 and #105), jsdom 29.1.1→30.1.3, oxlint 1.83.0→1.88.0, lucide-react 1.47.0→1.58.0, @types/node 26.6.2→26.6.5.
  - **Lockfile pinned to the requested targets, not to whatever floats.** `npm install --package-lock` is required (global `~/.npmrc` sets `package-lock=false`) and was used to regenerate; a plain regeneration resolved *past* the Dependabot targets (vite 8.3.8, vitest 5.1.0, lucide-react 1.73.0, oxlint 1.93.0, @vitejs/plugin-react 6.3.0). The direct deps were then installed at the exact target versions and the caret ranges restored, so the lockfile stays deterministic while `package.json` keeps the repo's range style. `npm ci` confirms lockfile/`package.json` consistency.
  - **undici target superseded.** jsdom 30 requires `undici@^8.12.1` (engines: Node >= 22.19.0), so Dependabot's `undici 7.30.1` (#108) cannot coexist with the jsdom bump. undici resolves to **8.12.4**, which carries the same security fix; jsdom 30's former 29.x pin is lifted because the project pins Node 22.23.2 (CI, security workflow, frontend Dockerfile).
- **Consequences**:
  - All eighteen Dependabot PRs are superseded and closed in favour of the consolidation PR; `main` is green (backend pytest + frontend lint/build/test).
  - `npm audit`: **0 vulnerabilities** — the earlier vite, undici and launch-editor advisories are gone.
  - `THIRD_PARTY.md` updated to the new exact versions; `undici` and `source-map-js` added as tracked transitive dependencies.
  - No application code changes were required by the bumps — no source or test compatibility fixes needed.
  - No telemetry schema or transport change; no `schema_version` bump. No new direct dependencies.

## 0027 – Drop unused @heroui/react and @heroui/styles dependencies (2026-11-15)
- **Status**: Accepted
- **Context**: `@heroui/react` and `@heroui/styles` (both pinned at `3.2.6`) were carried in `frontend/package.json` from the v1 scaffold, but an audit showed 0 HeroUI component imports across `frontend/src/components/`. Only two usages remained: `useTheme('dark')` in `frontend/src/main.tsx` and `@import "@heroui/styles"` in `frontend/src/index.css` (providing `@theme inline` color mappings for `background`, `foreground`, `surface`, `accent`, and `muted`). Carrying HeroUI also introduced recurring upstream `react-aria` peer-dependency conflicts (ADR 0023).
- **Decision**:
  - Removed `@heroui/react` (`3.2.6`) and `@heroui/styles` (`3.2.6`) from `frontend/package.json` and regenerated `frontend/package-lock.json` via `npm install --package-lock` (removing 46 transitive packages).
  - Replaced `useTheme` with a minimal local hook (`frontend/src/hooks/useTheme.ts`) that preserves the exact behavior (`heroui-theme` `localStorage` key, `prefers-color-scheme: dark` subscription when `'system'`, `useLayoutEffect` sync of `document.documentElement.classList` and `data-theme`).
  - Removed `@import "@heroui/styles"` from `frontend/src/index.css` and inlined `@theme inline` for the 5 palette tokens (`--color-background`, `--color-foreground`, `--color-surface`, `--color-accent`, `--color-muted`).
  - Hand-rolled Tailwind panels suit the 1080p wall-display constraint and keep the DOM shallow on a high-frequency telemetry render path.
- **Consequences**:
  - Smaller bundle and 46 fewer npm packages; `npm audit` remains at 0 vulnerabilities.
  - Eliminates the upstream `@heroui/react` / `react-aria` peer-dependency friction.
  - No telemetry schema or transport change; no `schema_version` bump. No new dependencies.

## 0028 – Dependabot batch: per-PR merges against `main` (2026-12-07)
- **Status**: Accepted
- **Context**: Fourteen Dependabot PRs were open — five pip bumps (backend, shared `requirements.txt`/`pyproject.toml`) and nine npm bumps (frontend, shared `package.json`/`package-lock.json`). All had green CI and clean mergeability, and `main` is unprotected, so ADR 0026's consolidation approach (one integration PR) was unnecessary: there was no review queue to serialise and no branch protection requiring an up-to-date head.
- **Decision**:
  - **Merge per PR, sequentially, each on its own green CI.** Squash merges keep `main` linear; backend and frontend groups are disjoint, so one from each group could merge in parallel, but within a group each merge invalidated the next PR's base.
  - **Rebase via `@dependabot rebase`, not local pushes to Dependabot branches.** Five PRs conflicted after earlier merges (`uvicorn` #130, `httpx` #129, `@tailwindcss/vite` #126, `vite` #118, `jsdom` #116); a rebase comment regenerated each lockfile/requirement diff and CI re-verified it. #116 conflicted a second time after vite #118 landed and was rebased again before merging.
  - **Backend** (`backend/requirements.txt`, exact pins): fastapi 0.162.0→0.165.1, uvicorn 0.54.0→0.55.0, pydantic-settings 2.16.2→2.16.4, httpx 0.28.1→0.29.0, pytest-asyncio 1.4.1.post1→1.5.0.
  - **Frontend** (`frontend/package.json`, caret ranges kept): tailwindcss 4.3.3→4.3.5, @tailwindcss/vite 4.3.3→4.3.5, vite 8.3.4→8.4.1, @vitejs/plugin-react 6.1.2→6.3.0, vitest 5.0.5→5.1.0, jsdom 30.1.3→31.0.1, oxlint 1.88.0→1.93.0, lucide-react 1.58.0→1.72.0, @types/node 26.6.5→26.6.6. The `vite` PR was opened for 8.3.8 but Dependabot's rebase resolved the `^8.3.4` range to 8.4.1.
  - **jsdom 31** requires `undici@^8.12.3` (resolved 8.12.4) and keeps the engine range `^22.22.2 || ^24.15.0 || >=26.0.0`; the pinned Node 22.23.2 (CI, security workflow, frontend Dockerfile) still satisfies it.
  - **Docs updated in a follow-up PR** (`ao/dependabot-prs/deps-ledger`) rather than inside the Dependabot PRs, because Dependabot rewrites its branches on rebase.
- **Consequences**:
  - All fourteen PRs are merged to `main`; `main` CI and Security workflows are green after the final merge.
  - `npm audit`: **0 vulnerabilities** against the merged lockfile.
  - `THIRD_PARTY.md`, `CHANGELOG.md` and this log record the new exact versions; `source-map-js` moved 1.2.2→1.3.0, `undici` stays 8.12.4.
  - No application code changes were required by the bumps — no source or test compatibility fixes needed.
  - No telemetry schema or transport change; no `schema_version` bump. No new direct dependencies.

## 0028 – Read-only dashboard protocol v1 (2026-12-31)
- **Status**: Accepted
- **Context**: The previous event schema (0.3.0) JSON-encoded structured data inside `payload.meta`, forced the frontend to rebuild all state in a reducer, and silently fell back to mock telemetry when the live source failed. The backup HTTP surface carried write routes and a client-baked token.
- **Decision**: Replace the stream with a `DashboardSnapshot` + `ActivityEvent` protocol (`schema_version` `1.0.0`): a full snapshot once per poll plus immediate activity frames; REST GET endpoints for on-demand detail (`/api/state`, config tree/file, logs, agent messages). Live source failures produce an explicit `unavailable` snapshot and a degraded `/health`; mock is only used when `NANOCLAW_ENABLED=false`. All write/backup HTTP routes and tokens are removed.
- **Consequences**: Read-only API (GET + WS only). Frontend state logic shrinks to a stream hook. `models.py`/`types.ts` are the mirrored contract. Histories of snapshot frames are bounded in `EventHub`. Non-Claude harnesses show “—” for usage.

## 0029 – shadcn/ui + Tailwind v4 flat light/dark rebuild (2026-12-31)
- **Status**: Accepted
- **Context**: The UI was dark-only (theme hardcoded), used 1,313 lines of bespoke CSS plus leftover HeroUI tokens, Google Fonts CDN, gradients/glows and 10–12 px labels; the roster strip duplicated nodes and clipped at 1080p.
- **Decision**: Adopt shadcn/ui component blocks on Tailwind v4 (Radix primitives, CSS-variable tokens, `.dark` class), self-hosted Geist Sans/Mono via Fontsource, and a flat palette with semantic status tokens. Layout: KPI header, conditional attention banner, ~60% routing flow, ~40% activity feed; Operations in a full-screen dialog with tabs. Theme defaults to `system`, persisted in `nanoclaw-theme`.
- **Consequences**: New runtime dependencies (all MIT/Apache-2.0/OFL-1.1, ledger updated) and no CDN calls. Self-hosted fonts increase bundle by ~150 KB. Both themes must be verified for contrast and at 1280×720 as well as 1920×1080.

## 0030 – Layered routing flow replaces the orchestrator tree (2026-12-31)
- **Status**: Accepted
- **Context**: The old tree assumed a single orchestrator; live topology is channels → primary agents → agent-to-agent links (14 agents, 26 edges, 5 channel types all wired to Marvin), and “orchestrator” was guessed from names or the first group.
- **Decision**: Render the real topology as layers computed by a pure function: channel buckets → primary agents (wired to channels) → agents by BFS depth from primaries, with oversized layers split into extra columns; disconnected agents go to an Unlinked tray; back edges are dashed. Nodes are accessible HTML buttons over an SVG edge layer, scaled to fit. Pulses highlight nodes/edges touched by recent activity; reduced motion disables them.
- **Consequences**: No fake hierarchy; channels are aggregated per type with chat counts. Very large graphs compress via scaling and node collapse into extra columns; a future limit for extreme agent counts can add a "+N more" tray.

## 0031 – Token/context/cost usage from OpenCode DB + Claude-style session JSONL (2026-12-31)
- **Status**: Accepted
- **Context**: Nanoclaw's central/session DBs do not persist token usage; a wall display needs cost and context pressure. Claude Code session JSONL files under `data/v2-sessions/<agent>/.claude-shared/projects/**/*.jsonl` contain assistant `message.usage` entries.
- **Decision**: Incrementally tail those files: first discovery reads backwards from EOF only to local midnight today (skipping files older than today), then follows appended bytes by offset/inode, deduping assistant message ids. Also read OpenCode session databases (`<session>/opencode-xdg/opencode/opencode.db`): today's assistant `message` rows are discovered by rowid (bounded backwards scan on startup, then rowid-incremental polling on mtime change) and contribute `tokens`, recorded `cost` and `modelID/providerID`. Context = OpenCode `tokens.total` (or Claude input + cache_read + cache_creation) from the latest assistant turn; Claude-style costs use the pricing table (`backend/app/pricing.py`, overridable via `NANOCLAW_PRICING_FILE`). Totals reset at local day rollover; context survives. Unknown models count tokens but are excluded from cost (unless OpenCode recorded a cost) and listed in the UI.
- **Consequences**: Live OpenCode-backed installations get real tokens/cost/context; Claude-backed groups use JSONL + pricing. Other harnesses show no usage. Costs are estimates unless recorded by OpenCode; pricing must be updated as rates change. Daily totals are memory-only (recomputed after restart).

## 0032 – Backup/restore moved to host-side CLI (2026-12-31)
- **Status**: Accepted
- **Context**: Backup/restore accounted for ~40% of the backend and introduced the only write surface, an optional shared token baked into the frontend bundle, and a writable Compose volume on a read-only dashboard.
- **Decision**: Remove `/api/backup/*`, `NANOCLAW_BACKUP_TOKEN`, `VITE_BACKUP_TOKEN`, the backup volume and the BackupRestore UI. Keep the backup library and expose it as `python -m app.backup.cli create|list|plan|restore-script` run from the backend virtualenv on the nanoclaw host. Operations → Backup only documents the CLI; no actions.
- **Consequences**: Dashboard is strictly read-only with no writable mounts. Backups require host shell access (appropriate for an operator task); CLI JSON goes to stdout, logs to stderr. `docs/BACKUP.md` and tests cover the CLI paths.

## 0033 – Precise pulse routing + conflict-free edge routing, schema 1.1.0 (2026-12-31)
- **Status**: Accepted
- **Context**: On the live wallboard, back edges to the primary agent were drawn as near-straight curves through boxes (mostly hidden), and blue pulses used only an `agent_id`: every channel edge appeared to talk to Marvin at once, and several Marvin→agent edges lit up together, looking like broadcasts that do not happen in the data. Nanoclaw agent-to-agent outbound rows store the target agent id in `messages_out.platform_id` (channel_type `agent`), while a2a replies chain through `in_reply_to`.
- **Decision**: Add optional `source_node` / `target_node` to `ActivityEvent` (schema bumped to `1.1.0`) carrying exact flow node ids (`channel:<type>`, `agent:<group id>`, or non-edge targets like `tool`/`admin`/`delivery`). Live source resolves channel/agent/a2a endpoints (including `platform_id` for agent sends and cache lookups for replies); mock sets them too. The frontend highlights only the edge whose endpoints match an event (exact or reversed direction), with a 3 s pulse window; tool events pulse only the agent node. Edge routing now uses per-side ports: adjacent-column edges (forward solid and backward dotted) stay inside the shared inter-column gutter as short S-curves; edges that span columns travel through free horizontal gaps between rows (falling back to an outer lane), and same-column back edges loop around the left gutter. No path crosses a node rectangle.
- **Consequences**: Visual pulses correspond 1:1 with real message events (no all-channel/all-agent flicker); back edges are fully visible and distinct from forward links. `frontend/src/lib/types.ts` mirrors the new fields; `API.md` documents schema `1.1.0`. Router geometry is covered by tests that assert edge waypoints never fall inside node rectangles.

## 0034 – Live working-state indicator for agents (schema 1.2.0) (2026-12-31)
- **Status**: Accepted
- **Context**: On the live wallboard, message events only appeared when a turn started and when it finished; in between, nothing showed what an agent was doing. `sessions.container_status` stays `running` for nearly all sessions (13/14), so the old state model showed almost every agent green, `container_state` is only written by the Claude provider (OpenCode sessions never write it), and heartbeats alone only tell liveness, not what is happening. OpenCode, however, records every turn part in its session DB (`part` rows: reasoning/text/tool with `state.status` and start times), and NanoClaw's `processing_ack` claims show an in-flight message.
- **Decision**: Add `active` and `phase` (`tool | thinking | responding | null`) to `AgentSnapshot` (schema `1.2.0`). The live source combines heartbeat freshness (≤15 s), `processing_ack` claims, Claude `container_state`, and a new read-only `OpenCodeStatusReader` (mtime-gated per session DB) that reports a running tool + start time or an unfinished assistant turn as thinking/responding. `state` is `running` only when active; up-but-idle containers are `idle`. OpenCode tool part transitions emit `tool` activity events (start/finish/failure) so the feed shows work between messages. UI: working nodes get a green border, pulsing status dot, spinner and live phase label (tool + elapsed, Thinking…, Responding…); the header counts working agents; idle/error/offline are visually distinct; Ops tables show phase/Now; the mock profile keeps one agent working at a time.
- **Consequences**: The header count and node states now reflect real work (e.g. 1/14 working instead of 13/14 "running"); agents show what they are doing without polling more aggressively. Long-running tools stay active for up to 30 minutes without heartbeat updates; stale running parts older than that are ignored. Harnesses that expose none of these signals fall back to idle.

## 0035 – Superseded OpenCode tool parts ignored; read-only banner actions (2026-12-31)
- **Status**: Accepted
- **Context**: An agent was stopped, its container restarted and later stopped while a turn was in flight. Its OpenCode DB kept a `bash` tool part with `state.status="running"` in an older assistant message, while newer messages completed normally. `OpenCodeStatusReader` scanned the last 40 parts and treated any `running` part as live, so the old orphan shadowed the completed turn: the dashboard showed the agent "running Bash for 17m" and raised the `tool-long` warning until the source's 30-minute cap expired. Separately, the attention banner's only action (Details) opened Operations where the same alert was shown again.
- **Decision**: Only accept a `running` OpenCode tool part when it belongs to the session's newest message (by `message.time_created`); running parts in older messages are ignored for live state. All running tool parts in the newest message are eligible (parallel tool calls), picking the latest `start_ms`; the reader still reports a genuinely last running part, and `source.py`'s 30-minute `oc_started` cap (plus heartbeat/claim freshness) bounds how long it can mark the agent active. Keep the dashboard strictly read-only: the banner adds contextual read-only actions instead of stop/restart controls — **Open agent** opens the AgentSheet for agent-scoped alerts (only when the agent id is still in the snapshot), **View logs** opens Operations → Logs for log alerts, **Details** still opens the Operations overview. `OpsDialog` takes a required controlled tab so the banner can open Logs directly; the alert live region contains only the text, not the action buttons.
- **Consequences**: An interrupted/restarted agent drops to idle as soon as a newer message exists, clearing the tool-long alert without waiting for the 30-minute timeout. No schema change (`1.2.0`), no new endpoints, no write path, no auth changes. Privileged agent controls (stop/restart) remain out of scope until the project adopts a deliberate authenticated command surface and a new threat model.

## 0036 – Routing flow: parent-adjacent columns and barycentric vertical placement (2026-12-31)
- **Status**: Accepted
- **Context**: The layered flow placed agents strictly by BFS depth and centre-stacked each column independently with a 12 px row gap. When a depth-1 layer overflowed the 8-row cap, its second chunk occupied the next column, so depth-2 children landed two columns away from their head agent (Frontend Engineer far right of mr-vibecoder while the overflow sat in between); sibling children stacked as a block instead of centring around their parent (Local Guide / Route Scout beside trip-control); and the tight gap left little room for edge lanes at 1080p.
- **Decision**: Assign each agent to the nearest free column to the right of `max(parent column)` (ideally `max(parent column) + 1`), where parents are neighbours in an earlier BFS layer; spill right only when columns are full (`maxRows` 8); columns may hold mixed depths when they have room. Place vertically by barycentre: each node's desired centre is the average centre of its already-placed neighbours to the left (channels and roots anchor to the band centre), then a pool-adjacent-violators fit enforces minimum separation; the tallest column sets canvas height and each column is shifted as a block to stay in the padded band. Raise the agent row gap from 12 px to 24 px (channels stay at 10 px).
- **Consequences**: Children stay in the nearest column to the right of their head agent and align to its row when they have a single parent and the column has room; siblings sharing a parent stack symmetrically around it when the column fits the band (otherwise the group is shifted inside the band); node cards never overlap. Dense layers can be slightly wider because overflow only moves right; column assignment still guarantees `child column > parent column`, so forward/back-edge (dashed) semantics are unchanged. No schema, API or transport change; `flowLayout.test.ts` locks in the placement rules and spacing.

## 0037 – Client-side aliases for repeated activity messages (2027-01-02)
- **Status**: Accepted
- **Context**: Recurring agent messages (e.g. periodic email checks) repeat the same content and crowd the live activity feed during a wall-display session. Operators want to replace a message's text with a short label without touching the read-only backend.
- **Decision**: Keep aliases client-side only. `lib/aliases.ts` parses/resolves an exact-match `Record<summary, alias>` map persisted in browser `localStorage` (`nanoclaw-aliases`), with malformed storage ignored. `useAliases` owns the map; `ActivityFeed` displays `resolveAlias(aliases, event.summary)`; the activity detail dialog (`ActivityDialog`, extracted from `App.tsx` to be testable and keyed by event id) offers **Add alias** next to **Open agent**, and shows **Edit / remove alias** with Save / Remove / Cancel once the message is substituted. An empty alias or one equal to the original removes the mapping. No backend write route, no schema change, no new dependency.
- **Consequences**: Aliases apply to every visible and subsequent occurrence of the exact summary in the live stream and survive reloads in the same browser, but are not shared across browsers/devices (consistent with the theme preference and the strictly read-only dashboard). Substring matches are intentionally not replaced; only whole-summary matches. The dialog displays the alias text while the editor shows the original target.

## 0038 – Host-level dashboard UI state (aliases + theme) (2027-01-02)
- **Status**: Accepted (supersedes the client-only storage decision in 0037)
- **Context**: Aliases set on a laptop did not appear on the wall-display TV because both aliases and theme were stored only in browser `localStorage` (per browser profile), and the dashboard has no server-side state. Operators want one shared configuration across screens; NanoClaw itself remains read-only.
- **Decision**: Add a dashboard-owned state file (`NANOCLAW_STATE_FILE`, Compose mounts `${NANOCLAW_HOST_STATE:-./state}` at `/data`, file `/data/ui-state.json`) containing `{ "aliases": {...}, "theme": "light"|"dark"|"system"|null }`. Expose `GET /api/ui-state` and the **only** write route `PATCH /api/ui-state` (partial update; `application/json` required, origin-checked, unknown fields rejected, ≤200 aliases / ≤200-char targets / ≤120-char labels / ≤64 KB file, atomic temp-file + `os.replace`, `0600`). Storage is opt-in: with `NANOCLAW_STATE_FILE` unset the route reports `enabled: false` and PATCH returns 503, so the public demo stays read-only (its compose override clears the variable and volume). Frontend `lib/uiState.ts` is a shared external store: hooks keep the `localStorage` cache for instant first paint and offline fallback, adopt host state when `enabled: true`, PATCH on change, and refresh on mount, every 30 s and on tab focus so a wall display picks up remote changes. No NanoClaw data is written; no protocol/schema change; no new dependency. Also made structlog resolve `sys.stderr` lazily (StderrProxy) so logging survives stream swaps/closed capture files.
- **Consequences**: Aliases and theme are shared across browsers/devices pointing at the same backend and survive container rebuilds on the host bind mount. The dashboard now has a small unauthenticated LAN write surface: anyone on the trusted LAN (or non-browser client) can change aliases/theme, which only affects display labels. Threat model recorded in `docs/threat-models/2027-01-02-ui-state.md`. Browsers without host state (demo, local dev default) behave exactly as before.

## 0039 – Collapse consecutive identical activity messages with a repeat counter (2027-01-02)
- **Status**: Accepted
- **Context**: Recurring agent messages (e.g. a periodic ProtonMail new-mail check) repeat verbatim in the live activity feed and push useful signals off the wall display. Aliases (ADR 0037/0038) shorten the text but the same row still repeats.
- **Decision**: Group consecutive identical events client-side. `lib/activityGroups.ts` folds the newest-first activity stream into `{event, count}` runs where identity is every displayed field — `kind`, `source`, `target`, `summary`, `tool` (null-normalised); `id`, `timestamp`, `agent_id`, `direction` and `status` do not break a run. `ActivityFeed` groups the whole stream before applying the All/Messages/Tools/Alerts tab filter (so counts are identical in every tab) and before the 80-row display cap; the row shows the newest event of the run, timestamp included, with text `resolveAlias(summary)` plus ` (nn)` when `count > 1` (so an alias reads `[alias] (nn)`). A different event between two identical ones starts a new run and restarts the counter. Clicking a collapsed row opens its newest event. Grouping applies to all activity kinds uniformly. Display-only: no backend, schema, transport or new dependency; the 200-event `useDashboardStream` buffer is unchanged. **Filter-scoped since ADR 0050** (runs now form over the rows the active tab shows).
- **Consequences**: Repeat floods take one row and leave room under the 80-row cap for older, different events. Counters describe the buffered stream (last 200 events), not all history, and old duplicates still occupy buffer slots. The pre-existing alias test now expects a single `Email check (2)` row because identical consecutive rows intentionally collapse.

## 0040 – Scrollable single-column fallback below 1024 px (2027-01-02)
- **Status**: Accepted
- **Context**: The dashboard is tuned for a 1080p wall display, but on a phone (390×844) it was unusable: `index.css` pinned `html/body/#root` to `height: 100%` with `body { overflow: hidden }`, so the document could not scroll at all, and below the `lg` breakpoint the stacked `main` grid gave the RoutingFlow card zero viewport height — its graph viewport is a `flex-1` box whose only child is absolutely positioned, so its auto-sized grid row collapsed to the 63 px header and all nodes were clipped. Even with height, the fit-to-box scale clamped at 0.35 turned 14 px labels into ~5 px.
- **Decision**: Keep the 1080p wall board unchanged at ≥ 1024 px and add a fallback strictly below it. `index.css` adds `@media (max-width: 1023.98px)` lifting the height lock (`height: auto`, `body { min-height: 100dvh; overflow-y: auto }`). `RoutingFlow` reads `matchMedia('(max-width: 1023.98px)')` and in compact mode draws the canvas at a fixed `0.9` scale in a `flex-none` viewport whose inline height is the scaled layout height, with `overflow-x: auto` so the flow pans horizontally instead of shrinking; the desktop branch keeps the existing `scale = max(0.35, min(w/layoutW, h/layoutH, 1.12))` fit. `ActivityFeed` is capped at `70dvh` below `lg` and keeps scrolling inside its `ScrollArea`. UI-only: no backend, schema, transport, dependency or write-path change.
- **Consequences**: A phone or portrait tablet can scroll the page and read the flow at ~13 px labels by panning. The desktop/TV path is gated by the same breakpoint, verified by identical structural geometry at 1920×1080 and 1280×720 before and after. Two `RoutingFlow` unit tests cover the compact and desktop branches; browser QA now also checks 390×844.

## 0041 – Hide the Operations Backup tab below 1024 px (2027-01-02)
- **Status**: Accepted
- **Context**: Follow-up to ADR 0040. The Operations dialog's Backup tab holds host-side restore CLI instructions, which are not actionable from a phone screen and crowd the tab row on the compact layout.
- **Decision**: Extract the compact breakpoint check into `hooks/useCompactViewport.ts` (used by `RoutingFlow` and `OpsDialog`). `OpsDialog` omits the Backup tab trigger and panel below `lg`, drops "backup instructions" from the dialog description there, and renders the Overview tab if `tab` was `backup`. ≥ 1024 px is unchanged.
- **Consequences**: Mobile Operations shows Overview / Usage / Configuration / Logs only. A desktop tab selection is preserved in App state; resizing to compact shows Overview without mutating the stored tab. UI-only: no API, schema or dependency change; three `OpsDialog` tests cover compact hide, fallback and desktop presence.

## 0042 – Pending decisions: read every human-blocking queue (schema 1.3.0) (2027-01-02)
- **Status**: Accepted
- **Context**: The dashboard only surfaced `pending_approvals` (0 rows on the live instance) while three other nanoclaw tables wait on a human: `pending_questions` (2 rows), `pending_channel_approvals` (9 rows) and `pending_sender_approvals` (0 rows). A "what's happening right now" wall that hides 11 open decisions is missing its most actionable signal. The pending envelopes store the message text as nested JSON (`message.content` is a JSON string with `{"text": …}`), and the question/approval rows carry `options_json` + `expires_at` the dashboard ignored.
- **Decision**: Bump the protocol to **1.3.0** and add `DashboardSnapshot.pending: PendingDecision[]` (`id, kind: approval|question|channel|sender, title, detail, agent_id, source, subject, created_at, expires_at, options[]`). `central.py` reads the three optional tables (added to `OPTIONAL_TABLES`, per-column probe) and extends the approvals select with `expires_at`, `channel_type`, `payload`, `options_json`. `source.py` builds one unified, newest-first list, emits a single `pending-decisions` alert (`kind: "pending"`, severity warning) with counts by kind and oldest age, and emits `approval`/`question` activity events for newly appearing decisions (seeded at startup so existing queued items do not flood the feed). `util.extract_text` recursively unwraps nested JSON envelopes. Frontend: header **Decisions** counter, banner **Review** button, new `NeedsYouDialog` showing options, age, expiry countdown, source, subject and agent link. PII rule: `subject` (requester handle / channel name) is masked on always-visible surfaces (`maskIdentity`) and shown in full only inside the on-demand dialog; the alert contains counts and ages only. Mock (demo + default) carries the same shape.
- **Consequences**: On live data the banner reads "11 decisions waiting on you — 2 questions · 9 channel requests · oldest 181d" and the header shows 11. Read-only unchanged: no new write route, no new network surface, no new dependency. `pending[]` is additive, so older 1.2.0 clients ignore it; `models.py` and `types.ts` are mirrored and the schema contract test covers `PendingDecision`. The alert is `warning` (not `error`) because stale queues would otherwise pin the banner red indefinitely; the dialog surfaces the age and expiry. Threat model data inventory updated: titles, choice labels and masked sender identities are now part of the unauthenticated LAN snapshot.

## 0043 – Exposure and capability signals (schema 1.4.0) (2027-01-02)
- **Status**: Accepted
- **Context**: The wallboard showed what agents did but not who could reach them or what they were equipped with. The live instance has 12 unregistered senders (693 messages), a `public` `unknown_sender_policy` on the CLI channel, 3 roles across 17 users, and per-agent MCP servers/mounts/effort in `container_configs`; one session also carries an ssh-mcp `audit.log` (2 756 allowed/denied command records). `container_configs.mcp_servers` embeds literal credentials in its `env` blocks, so it must never be surfaced verbatim.
- **Decision**: Bump the protocol to **1.4.0**. `central.py` reads `unregistered_senders`, `user_roles`, `users`, `user_dms`, `agent_group_members` plus the extra `messaging_groups` columns (`instance`, `is_group`, `unknown_sender_policy`, `denied_at`) and `container_configs` fields (`effort`, `mcp_servers`, `additional_mounts`, `image_tag`); `mcp_servers` is reduced to **sorted key names** and `additional_mounts` to **container paths only**. New `ssh_audit.py` reads `opencode-xdg/ssh-mcp/audit.log` (cached by mtime/size, ≤4 MB tail, per-agent summary: allow/deny counts for today + last command with credential patterns redacted and truncated to 120 chars). Models add `ChannelBucket.{policy,open,is_group,instance}`, `AgentSnapshot.{effort,mcp_servers,mounts,remote_commands_today,remote_denied_today,last_remote_command,last_remote_command_at}`, `UnregisteredSender`, `ExposureSummary` and `DashboardSnapshot.exposure`. Alerts: `open-channel` (any `public` channel other than the local CLI) and `unregistered-senders` (only when an unknown sender was active in the last 24 h), both `warning`, `kind: "exposure"`. Frontend: channel `open` warning dot + policy tooltip, header/banner unchanged, Operations **Access** tab (policies per channel + unknown-sender table), Overview **Exposure** card, AgentSheet effort/tools/mounts/remote-command rows. Mock demo profile carries the same fields.
- **Consequences**: Live snapshot: 12 unknown senders (1 in 24 h, 693 messages), open channel `cli` only → no open-channel alert, roles 2 owners / 1 admin across 17 users, Marvin shows 15 MCP server names and 4 mounts, remote commands 0 today. Read-only unchanged: no new route, no write path, no dependency; the ssh audit reader is the first reader over non-SQLite session files (cached + bounded). Threat model updated: MCP names, mount paths, unknown-sender handles and redacted ssh commands are now in the unauthenticated LAN snapshot; secrets (MCP env blocks, raw commands) are explicitly filtered out.

## 0044 – What an agent is working on: task title, excerpt, logs, tool output (schema 1.5.0) (2027-01-02)
- **Status**: Accepted
- **Context**: The wallboard showed *which* agent was busy and *which tool* it ran, not *what task* it was doing. Live OpenCode databases carry `session.title` and `text`/`compaction` parts (540 text, 24 compaction on the instance), and two more surfaces were unused: per-agent `logs/groups/<folder>/container.log*` and `opencode-xdg/opencode/tool-output/tool_*` files (18 in one session).
- **Decision**: Bump the protocol to **1.5.0**. `opencode_status.py` adds `task_title` (newest `session.title`), `excerpt` (newest `text` part of the newest message, whitespace-collapsed, ≤140 chars), and `compacting` (a `compaction` part in the newest message) to its status payload. `source.py` maps them to `AgentSnapshot.{task_title,task_excerpt,compacting}` and adds `memory_files` / `memory_updated_at` from `groups/<folder>/memory/**` (scanned at most every 60 s per agent). Two new origin-checked read routes: `GET /api/agents/{id}/logs?limit=` (tail of `container.log*` files, rotation-safe, last 256 KB per file) and `GET /api/agents/{id}/tool-output` (newest `tool-output` file, first 400 chars, whitespace-collapsed, credential-redacted via `ssh_audit.redact_command`-style regex). `AgentSheet` fetches both when opened, shows a **Working on** block, memory row, **Container log** tail (40 lines, errors red) and **Latest tool output**. `TelemetrySource` gains `agent_logs` / `agent_tool_output` (live + mock + unavailable).
- **Consequences**: Live snapshot now exposes task titles for all 15 agents (e.g. "Checking agents after backend work", "Ship AISI + DseWiki log updates"), memory counts (2–70 files), and the sheet streams the container log and tool output. Outputs are bounded (256 KB file tail, 40 rendered lines, 400-char excerpt) and redacted; no write path, no new dependency, read-only unchanged. Threat model updated: container log lines and tool-output excerpts join the unauthenticated LAN surface.

## 0045 – Scheduling and delivery metrics (schema 1.6.0) (2027-01-02)
- **Status**: Accepted
- **Context**: The snapshot tracked token usage but not whether NanoClaw's messages actually got delivered or how long turns took. The live instance has 30 recurring tasks, 549 future `process_after` rows, 48 411 completed `processing_ack` rows, 19 947 delivered vs 19 failed deliveries, and `tries` retry counts — all already on disk and ignored.
- **Decision**: Bump the protocol to **1.6.0**. `SessionWatcher.metrics()` (invalidated whenever an inbound/outbound DB mtime changes, recomputed lazily) computes: future scheduled wakes (`process_after > now`), next wake time, `recurrence` count, `tries > 0` retries, today's `delivered` rows split delivered/failed with delivery latency (`delivered_at` − `messages_out.timestamp`) and today's `processing_ack` turn latencies (matched to today's inbound timestamps, p50/p95 via nearest-rank percentile). Naive SQL timestamps are read as UTC (nanoclaw convention); `messages_in.timestamp` is ISO-Z. New `DeliverySummary` on `DashboardSnapshot.delivery`; new per-agent `scheduled_pending`, `next_wake_at`, `recurring_tasks`, `retries`. `ActivityEvent.attachments` counts files in `<session>/inbox/<id>` or `outbox/<id>`. Frontend: Operations Overview **Delivery & schedule today** card, AgentSheet rows, header "wake in 19s" chip when the next wake is ≤60 min, attachment count in the Activity dialog; new `formatUntil` helper. Mock carries sample values.
- **Consequences**: Live snapshot: delivered 4/0 (100%), avg latency ~1.75 s, 569 turns today (p50 30 s, p95 57 s), 13 scheduled pending, 30 recurring, next wake in seconds for Marvin, 21 retries instance-wide. Read-only unchanged — all metrics derive from existing reads; no new route, write path or dependency.

## 0046 – Instance hygiene: breaker, backup age, error log, versions, config drift (schema 1.7.0) (2027-01-02)
- **Status**: Accepted
- **Context**: The dashboard could see agent activity but not whether the instance itself was healthy. The live host has `data/circuit-breaker.json` (attempt 1, 2026-12-31T14:41Z — tripped within the last day), a **stale** newest full backup (Nov 15, 48 days old) with `logs/backup.log` repeating "Last full backup is older than 7d" and a Node ABI error in `backup.error.log`, a 128 MB `logs/nanoclaw.error.log` never read, `versions.json` (onecli 1.45.0 / 2.11.0), `upgrade-state.json` (2.1.25), `v2.db.schema_version` 17, and per-agent `groups/<folder>/container.json` copies that can drift from `container_configs`.
- **Decision**: Bump the protocol to **1.7.0**. New `hygiene.py` (`HygieneReader`, mtime-cached) reads breaker, upgrade state, onecli versions, newest `data/backups/nanoclaw-backup-*` mtime, `nanoclaw.error.log` size + count of `ERROR` lines in the last 256 KB, `SELECT MAX(version) FROM schema_version`, and per-agent `container.json`. `InstanceInfo` gains `upgrade_version`, `upgrade_at`, `schema_version`, `onecli_versions`; `SystemHealth` gains `circuit_breaker_at`, `breaker_attempt`, `backup_at`, `backup_age_days`, `error_log_bytes`, `error_log_recent`; `AgentSnapshot.config_drift` compares provider/model/effort/skills against the DB. Alerts (`kind: "hygiene"`): `backup-stale` (threshold `NANOCLAW_BACKUP_STALE_DAYS`, default 7), `circuit-breaker` (within 24 h), `version-drift` (upgrade state vs `package.json`), `config-drift`. Alert order is now normalised pending → exposure → hygiene so the banner stays action-first. Frontend: Operations Overview **Hygiene** card, AgentSheet drift badge.
- **Consequences**: On live data the banner reads "11 decisions waiting on you … (+2 more alerts)" and a `backup-stale` alert says "Last full backup is 48 days old"; the Hygiene card shows backup 48 days, breaker attempt 1 (1d ago), error log 122.1 MB / 370 recent error lines, v2.1.25 · schema 17 · upgraded to 2.1.25 · onecli 1.45.0 / 2.11.0; no agent currently shows config drift. Read-only unchanged; no new route or dependency; every read is mtime-cached.

## 0047 – Dismissible banner notices in host UI state (2027-01-02)
- **Status**: Accepted (2027-01-02)
- **Context**: The attention banner repeats the top notice (pending decisions, unknown senders, context pressure, …) on every screen, with no way to acknowledge it on the wall display without it coming straight back on the next snapshot. Operators want to clear a notice on the main screen while still being able to see it in Operations.
- **Decision**: Extend the dashboard UI-state store (ADR 0038) with `dismissed_alerts: string[]` in `NANOCLAW_STATE_FILE` and `GET`/`PATCH /api/ui-state` (deduplicated alert ids, ≤100 ids of 1–120 chars; other fields preserved when omitted; old files without the field load with `[]`). On the frontend, `lib/uiState.ts` parses `dismissed_alerts` and maps it to `dismissedAlerts`; new `hooks/useDismissedAlerts.ts` mirrors `useAliases`/`useTheme` (localStorage cache `nanoclaw-dismissed-alerts`, host state authoritative when `enabled`, PATCH on change, 30 s/focus polling). `App` filters `snapshot.alerts` by dismissed ids before `AttentionBanner`, which gets a dismiss (×) button for the notice it displays; `OpsDialog` (Overview → Alerts) still lists every alert, tagging dismissed ones with a **dismissed** badge and a **Restore** button. Identity is the alert `id` (notice topic), so a dismissed notice stays hidden in the banner until restored; the Operations list is the recovery path. No telemetry schema/transport change, no new write route, no dependency.
- **Consequences**: Dismissing on one device clears the same notice on every device sharing the backend; on the public demo (state file disabled) dismissals remain browser-local like aliases/theme. Threat model `2027-01-02-ui-state.md` updated (bounded list, no secrets, LAN-wide mutability + Operations recovery). Anyone on the trusted LAN can dismiss/restore notices, which only hides banner alerts — the alerts themselves remain visible in Operations and on the API.

## 0048 – Live "what is it doing" excerpt from OpenCode assistant parts (2027-01-02)
- **Status**: Accepted (2027-01-02)
- **Context**: Active-work cards showed `task_title` (OpenCode `session.title`, set once per session — e.g. "Checking agents after backend work" / "Diagnostic ping ack reply") and often no excerpt, because `opencode_status.py` only looked for a `text` part in the newest message, which mid-turn usually only has reasoning + tool parts. The OpenCode DBs do carry real-time detail (running tool `state.input`, streaming `reasoning` text). Operators asked whether that was the only signal and why the cards looked frozen.
- **Decision**: Keep `task_title` as the session title and recompute `excerpt` (≤140 chars, no schema/protocol change) from the newest **assistant** part (joined to `message.data.role` so user/system prompts are never used; the join falls back to the part-only query if an older DB lacks that column): tool parts become `"<Tool>: <input summary>"` (command / filePath / path / pattern / url / query / description / prompt / question / title / to / name, collapsed, credential-redacted via `ssh_audit.redact_command`, ≤110 chars); text and reasoning parts become their collapsed text. Parts of the newest message win with recent assistant parts as fallback; empty streaming stubs are skipped; one ordering key `(created_ms, updated_ms, id)` is shared with `newest_part`/phase. The Active work card renders the live excerpt as the main line with the session title muted beneath (AgentSheet keeps title + excerpt). Also replaced the thick coloured left border on routing agent nodes and Active work cards with a uniform 1px state-colour border.
- **Consequences**: On live data Marvin's excerpt now reads the running `Bash: …` command and Mr White Hat's reads the current reasoning line, updating each time OpenCode writes a part (snapshot every ~1 s). Excerpts can include reasoning text and tool inputs (commands/paths) — bounded and already within the LAN snapshot boundary; threat model 2026-12-31.md updated. No schema/transport change; no new dependency.

## 0049 – Routing flow: bi-directional dotted connections with travelling message dots (2027-01-02)
- **Status**: Accepted (2027-01-02)
- **Context**: The routing graph drew parent→child connections as solid forward lines and return messages as dotted back lines, and "activity" was a pulsing hot edge. Which way a message actually went was implicit in the line style, and a busy connection could only pulse, not show direction or flow.
- **Decision**: Frontend-only change. `computeFlowLayout` collapses reciprocal agent links into one edge per undirected pair (`pairKey`), routed left→right when the pair spans columns, and every edge — channel→agent included — carries the same plain dotted style (`dasharray 1 7`, `muted-foreground` at 45 % opacity, no markers). `FlowEdge` replaces the `dashed` flag with `route: 'forward' | 'back'` and adds `reversePath` (the same geometry reversed, via a new `reversePath()` helper that reverses M/L/Q/C path data and round-trips). `RoutingFlow` drops the hot-edge pulse and instead renders one `MessageDot` per recent activity whose `source_node`/`target_node` match a connection: a blue (`--info`) dot travels `source → target` in 1 s (either `path` or `reversePath`), hovers 1 s at the destination, then fades over 300 ms and unmounts. Positions come from `getPointAtLength` on a hidden guide path driven by `requestAnimationFrame`; `prefers-reduced-motion` skips the travel and shows the dot at the destination. The `.flow-edge-pulse` CSS is removed and the legend gains a **Message** entry.
- **Consequences**: One edge per connection means the graph is smaller and reads the same in both directions; direction is only ever shown by a message in flight. The pulse styling is gone, so a connection with no recent traffic is static. No telemetry schema, transport or dependency change; dots are local animation state only.

## 0050 – Group activity repeats within the active filter tab (2027-01-02)
- **Status**: Accepted (2027-01-02)
- **Context**: ADR 0039 grouped the whole stream before the All/Messages/Tools/Alerts filter so counts were identical in every tab. On live data that defeats the feature where it matters: a periodic ProtonMail new-mail check arrives every minute with tool events from the same/other agents in between, so in the **Messages** tab three identical checks rendered as three separate rows — the tool rows that broke the run are not even visible there.
- **Decision**: Amends ADR 0039's ordering: `ActivityFeed` now filters by the active tab first and then calls `groupActivities` on the matching events (`activities.filter(matchesFilter) → groupActivities → slice(0, 80)`). Identity, alias handling, the `(nn)` suffix, newest-event timestamp/click and the 80-row cap are unchanged; only the adjacency definition changes. Consequence for the tabs: in **Messages** (kind `message`/`response`) identical messages collapse even when tool events sat between them; in **All** nothing is filtered, so the same three checks still render as three rows because the tool rows are visibly in between; the same rule applies symmetrically to **Tools** and **Alerts**. Counters can therefore differ between tabs by design.
- **Consequences**: The feed no longer shows an unexplained "(2)" split by invisible rows. Display-only: no schema, transport, backend or dependency change, no write path; the grouping stays pure client-side rendering over the 200-event buffer.

## 0051 – Routing flow: direct links between stacked same-column agents (2027-01-02)
- **Status**: Accepted (2027-01-02)
- **Context**: On the live host mr-vibecoder and Frontend Engineer sit in the same column (both are depth-1 neighbours of Marvin) and are connected to each other. The only same-column route was the outer-lane loop — leave the card's left side, run up to the top lane, come back down into the other card's left side — so that connection rendered as a long line with four elbows across the top of the canvas. Port ordering (by the neighbour's centre Y) also put the pair on the same half of both cards rather than facing each other.
- **Decision**: Two changes in `frontend/src/lib/flowLayout.ts`, no config switch. (1) `assignPorts` ranks same-column endpoints by direction instead of Y: a neighbour below takes the last (bottom) port, a neighbour above the first (top) port, other-column neighbours keep the Y ordering — stacked cards now meet at facing ports. (2) `EdgeGeometry.routeBack` routes a same-column pair as a single cubic through the shared gutter when `isAdjacentInColumn` finds no other card between them (stacked neighbours), keeping the outer-lane polyline for pairs that span a card in between. No change to column assignment, node placement, channel edges, `reversePath` or the message dots.
- **Consequences**: Stacked same-column links draw as one short curve beside the cards (live layout: `M 516 257.3 C 487 257.3, 487 182.7, 516 182.7` instead of the top-lane loop) and the neighbouring links keep their relative order on the other ports. Links that cross a card still detour as before. Frontend-only, no schema/transport/API/dependency change; two flowLayout tests added (facing ports + direct curve, and the outer-lane fallback with a card in between).

## 0052 – Latest inbound request on active work (schema 1.8.0) (2027-01-02)
- **Status**: Accepted (2027-01-02)
- **Context**: The Active work cards and Agent sheet showed the OpenCode session title (`task_title`, e.g. "Checking agents after backend work") — written once per session and stale for the whole conversation — while the live excerpt was updating beneath it. Asking an agent something inside its existing session does not create a new OpenCode session or title; the ask is a new `messages_in` row in NanoClaw's inbound DB (the same data the activity feed already turns into a message event).
- **Decision**: Bump the protocol to **1.8.0**. Add `AgentSnapshot.task_request`: the newest `trigger = 1` row in `messages_in` for the agent's current session(s) (latest by timestamp across its session watchers; task and agent-to-agent asks included, accumulated `trigger = 0` context excluded, with a part-only fallback query for older schemas without `trigger`). `SessionWatcher.latest_inbound()` is mtime-cached; `source.py` unwraps content via `extract_text`, collapses and credential-redacts it via `redact_command`, capped at 140 chars. Mock profiles populate `task_request`. Frontend: the Active work card renders the live excerpt as the main line and `task_request` as the muted byline (falling back to `task_title` when no request exists); `AgentSheet`'s **Working on** block leads with `task_request` (falling back to `task_title`) above the live excerpt. `task_title` stays in the protocol/API as the session title.
- **Consequences**: On live data the card shows the actual request (e.g. Marvin's latest channel/agent message or scheduled task prompt) instead of the stale session title, updating as new inbound rows arrive; `trigger = 0` accumulated context never becomes the request line. Request text (like message content) joins the unauthenticated LAN snapshot — bounded to 140 chars and credential-redacted; threat model 2026-12-31.md updated. No new route, write path, or dependency; read-only unchanged.
