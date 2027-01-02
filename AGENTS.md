> **Opencode Configuration**: This repository is self-contained for [Opencode](https://opencode.ai). Project config, subagents (`@orchestrator`, `@general`, `@scout`, `@docs`), slash commands (`/start`, `/release`, `/decision-log`), and project-modified skills (`governance`) live under `.opencode/`. Generic subagents (`@explorer`, `@github`, `@reviewer`, `@security-auditor`), commands (`/plan`, `/handoff`), and universal skills come from your global `~/.config/opencode/` config.
>
> **CRITICAL FOR OPENCODE SESSIONS**: Run `/start` first — it prompts for task type and description, suggests a branch name, loads the governance skill, reads the workflow playbook, classifies data, and creates the branch. Follow everything in `docs/OPENCODE_WORKFLOW.md` — it is the leading source of workflow/governance rules for OpenCode usage in this repo. After reading it, continue with the instructions in this `AGENTS.md` and any additional files it references.
>
> If `/start` is unavailable, fall back to the manual sequence:
> 1. Ask the user for task type and description, then agree on a branch name.
> 2. Load the `governance` skill.
> 3. Read `docs/OPENCODE_WORKFLOW.md`.
> 4. Classify the data (default INTERNAL).
> 5. `git checkout -b <branch-name>`.

# Project overview

Read-only, single-screen **widescreen 1080p wall display** (TV via HDMI,
Firefox) for **NanoClaw** — "what's happening right now". The backend streams a
`DashboardSnapshot` + `ActivityEvent` stream over WebSocket (schema `1.2.0`)
from the real nanoclaw checkout (read-only SQLite + session JSONL) or from a
clearly-labelled mock source. The frontend renders a KPI header, a conditional
attention banner, a layered routing flow (channels → primary agents → agent
links), a filterable live activity feed, an agent drill-down sheet and an
on-demand read-only Operations dialog (overview, usage, config, logs, backup
instructions).

## File layout at a glance

```
nanoclaw-dashboard/
├── backend/app/
│   ├── main.py               # FastAPI app, lifespan loop, read-only GET routes, /ws/events
│   ├── config.py             # NANOCLAW_* settings (pydantic-settings)
│   ├── security.py           # strict origin validation
│   ├── events.py             # EventHub: latest snapshot + activity buffer + fan-out
│   ├── models.py             # protocol Pydantic models (SCHEMA_VERSION 1.2.0)
│   ├── uistate.py            # host-level dashboard UI state (aliases, theme, dismissed notices) JSON file
│   ├── pricing.py            # model pricing + context limits -> estimated cost
│   ├── util.py               # timestamp normalization, summaries, token helpers
│   ├── logging.py            # structlog JSON -> stderr
│   ├── backup/               # host-side backup/restore library + cli.py (NO HTTP)
│   └── telemetry/
│       ├── base.py           # TelemetrySource interface + UnavailableSource
│       ├── mock.py           # mock source (default / demo profiles)
│       └── nanoclaw/
│           ├── source.py     # live source: watchers, topology, alerts, snapshot
│           ├── central.py    # read-only v2.db reader + schema probe
│           ├── usage.py      # incremental JSONL token/context tracker
│           ├── logs.py       # rotation-safe log tailer
│           ├── host.py       # /proc metrics + nanoclaw version
│           └── config_files.py # allow-listed markdown config reader
├── backend/tests/            # pytest: routes, WS, fixture-based live source, schema guard, backup
├── frontend/src/
│   ├── components/ui/        # shadcn/ui primitives (button, card, badge, tabs, sheet, dialog, ...)
│   ├── components/display/   # DisplayHeader, AttentionBanner, RoutingFlow, ActivityFeed, ActiveWork, ActivityDialog, AgentSheet
│   ├── components/ops/       # OpsDialog (Overview, Usage, Configuration, Logs, Backup)
│   ├── hooks/                # useDashboardStream, useTheme, useAliases, useDismissedAlerts, useFetchJson, useElementSize, useNow
│   ├── lib/                  # flowLayout, activeWork, types, format, channels, activityMeta, aliases, config, utils
│   ├── App.tsx / main.tsx / index.css  # shell + Tailwind v4 tokens (light/dark)
│   └── test/                 # setup + fixtures
├── docs/                     # ARCHITECTURE, BACKUP, DEMO, decision-log, threat-models, screenshots
├── scripts/                  # install_dashboard.sh, sync_wiki.sh, repo_id.sh
├── docker-compose.yml / docker-compose.demo.yml
├── API.md / README.md / SECURITY.md / THIRD_PARTY.md / CHANGELOG.md
└── .env.example
```

## Defaults & port mappings

- Backend dev: `uvicorn app.main:app --reload --port 8000` → http://localhost:8000, health `/health`
- Frontend dev: `npm run dev` (Vite, port 5173) proxies `/api` and `/ws` to `localhost:8000`
- Docker: backend `${BACKEND_PORT:-8000}`, frontend `${FRONTEND_PORT:-4173}`; nginx proxies `/ws/` and `/api/`
- Mock mode is the default (`NANOCLAW_ENABLED=false`); no nanoclaw host needed.
- Live mode: `NANOCLAW_ENABLED=true` + read-only `NANOCLAW_ROOT`. A live failure yields
  an explicit `unavailable` snapshot — **never** silently mock data.
- `VITE_BACKEND_WS_URL` overrides the WebSocket endpoint (same-origin by default).

## Live nanoclaw host

- The production host runs the stack in Docker with `NANOCLAW_ENABLED=true` and a
  read-only bind mount (`NANOCLAW_HOST_DATA` → `/nanoclaw:ro`). Host details are
  private — not in this public repo.
- Deploy: `git pull origin main && docker compose up --build -d` on the host.
  Frontend `:4173`, backend `:8000`. No backup volume, no writable mounts.
- Live-debugging loop: **fix → validate (lint/build/test) → push to main → deploy to host**.

## Demo sync policy (must stay current)

- The **public demo must always serve the latest green `main`** — never leave it
  on an old feature branch or stale build.
- The demo host runs `scripts/sync_demo.sh` from cron (every 10 minutes): it
  fetches `origin/main`, waits for the required GitHub check-runs
  (`test-backend`, `build-frontend`, `test-frontend`, `deps-python`,
  `deps-node`, `secrets`) to be green, fast-forwards, rebuilds the demo compose
  stack, verifies `/health` (`source: mock`) and the frontend title through the
  frontend container, and rolls back on failure.
- If CI job names change, update `REQUIRED_CHECKS` in `scripts/sync_demo.sh`.
- After a change that affects the demo (UI, mock profile, compose, `.env`
  keys), verify the public demo reflects `main`; run the sync script on the
  demo host to deploy immediately instead of waiting for cron.
- Public demos behind a domain must set `NANOCLAW_ALLOWED_ORIGINS` in the host
  `.env` (otherwise WebSocket connections close with 4003). Host-specific
  values stay on the host — never commit them.

## Visual + UX requirements

- **Flat**, modern light **and** dark themes via CSS-variable tokens in
  `src/index.css` (`.dark` class, default `system`, persisted `nanoclaw-theme`).
  No gradients, glows or decorative shadows. Status colors: success/warning/
  destructive/info. Cards/nodes use a **uniform 1px border** (state colour on
  the whole border: success working, destructive error, default idle) — no
  thick coloured side bars.
- **shadcn/ui + Tailwind v4** blocks (`components/ui/*`); keep new UI built from
  these primitives, self-hosted Geist fonts (no CDN), lucide icons.
- **Display mode**: KPI header, conditional attention banner, ~60% RoutingFlow
  (layered channels → primaries → agents, unlinked tray), ~40% right column
  (ActivityFeed fills the rest; ActiveWork underneath auto-sizes: one card row
  minimum — 3 cards on 1080p — grows per row with active tasks, capped at
  3 rows / 45vh then scrolls, shrinks back as tasks finish).
  No separate roster strip; agent nodes carry state/tool/context.
- Legible at TV distance: base 14–16 px, KPI numbers large, labels ≥11 px;
  verify light/dark at 1920×1080 and 1280×720.
- **Below 1024 px (`lg`)** the wallboard becomes a scrollable single column:
  page scroll enabled, RoutingFlow at a fixed 0.9 scale that pans horizontally
  (never shrunk below legibility), ActivityFeed capped at `70dvh`, ActiveWork
  stacked under it at `h-80`, and the
  Operations dialog hides its Backup tab (`hooks/useCompactViewport.ts`). Keep every
  mobile rule gated below `lg` so the TV layout (≥ 1024 px) is unchanged; a
  change to the desktop fit-to-box scale affects TVs and must be deliberate.
- Meaningful motion only (activity rings, message dots on routing connections,
  recent-node flashes); respect `prefers-reduced-motion`. All controls
  keyboard-accessible with focus rings.

## Governance & checklist

- Governance is normative: threat modeling, dependency pinning, SBOMs, ADRs,
  and documentation are mandatory.
- Keep docs current before merging: `README.md`, `API.md`,
  `docs/ARCHITECTURE.md`, `SECURITY.md`, `THIRD_PARTY.md`, `CHANGELOG.md`,
  `docs/decision-log.md`, `AGENTS.md`.
- Threat model every new network interface or data store; link from
  `docs/decision-log.md`. Current model: `docs/threat-models/2026-12-31.md`.
- When altering telemetry schema or transport: bump `schema_version`, update
  `backend/app/models.py` **and** `frontend/src/lib/types.ts`, add an ADR.
- **Prerequisites**: Node 22.23.2, Python 3.11+.
- **Before pushing**: `cd backend && pytest && cd ../frontend && npm run lint && npm run build && npm test`.
- **Lockfile discipline**: global `~/.npmrc` has `package-lock=false`. Always use
  `npm install --package-lock` (or `npm ci`) when updating frontend dependencies,
  otherwise `package-lock.json` won't be regenerated and CI will fail on `npm ci`.
- Keep `THIRD_PARTY.md` in sync with new deps (exact version + license).
- Backups are host-only: `python -m app.backup.cli` (see `docs/BACKUP.md`). The
  only write route is `PATCH /api/ui-state` for dashboard-owned UI state
  (`NANOCLAW_STATE_FILE`, mounted at `/data` via `NANOCLAW_HOST_STATE`); never
  write to the NanoClaw mount and do not add other write routes or tokens.
- Wiki is auto-synced from `docs/` via `./scripts/sync_wiki.sh`; run it
  after changing `docs/ARCHITECTURE.md` or `docs/decision-log.md`.
- Container workflow: `docker compose up --build` reads `.env` defaults.
  Update Compose + nginx.conf if transport paths change.
- Nanoclaw host integration: read-only bind mount
  (`NANOCLAW_HOST_DATA` → `NANOCLAW_CONTAINER_DATA`), `NANOCLAW_ENABLED=true`.
  Never write to the mounted folder.
