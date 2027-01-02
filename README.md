# Nanoclaw Dashboard

[![CI](https://github.com/niels-emmer/nanoclaw-dashboard/actions/workflows/ci.yml/badge.svg)](https://github.com/niels-emmer/nanoclaw-dashboard/actions/workflows/ci.yml)
[![Security](https://github.com/niels-emmer/nanoclaw-dashboard/actions/workflows/security.yml/badge.svg)](https://github.com/niels-emmer/nanoclaw-dashboard/actions/workflows/security.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-blue?logo=python)](backend/pyproject.toml)
[![Node 22.23.2](https://img.shields.io/badge/Node-22.23.2-blue?logo=node.js)](frontend/package.json)

> Read-only, single-screen 1080p wallboard for NanoClaw: see what your agents
> are doing right now, who is delegating to whom, what it costs, and what needs
> attention — in light or dark. Below 1024 px wide it falls back to a scrollable
> single-column layout, so it also works on a phone or portrait tablet.

**Live demo:** <https://nanoclaw-dashboard-demo.macjuu.com> — the demo mock
profile with synthetic data, kept in sync with the latest green `main`.

<p align="center">
  <img src="docs/screenshot.png" alt="Nanoclaw Dashboard dark theme on the public demo instance" width="720" />
  <br />
  <em>Dark theme · public demo instance (synthetic mock data)</em>
</p>

<p align="center">
  <img src="docs/screenshot-light.png" alt="Nanoclaw Dashboard light theme on the public demo instance" width="720" />
  <br />
  <em>Light theme · public demo instance (synthetic mock data)</em>
</p>

NanoClaw has no general HTTP API, so this dashboard reads a NanoClaw checkout
directly and **read-only** — its SQLite databases, session logs, OpenCode
usage database and `logs/nanoclaw.log` — and turns them into one glanceable
screen: a KPI header, a layered routing flow (channels → primary agents →
agent-to-agent links), a filterable live activity feed with an active-work
strip underneath, agent drill-down and an on-demand Operations view. Mock
mode is clearly labelled; a failing live source shows an explicit error and
never silently falls back to fake data. Telemetry is read-only (GET +
WebSocket); the single write route stores the dashboard's own UI state
(activity aliases, theme, dismissed notices) in a dashboard-owned file —
never NanoClaw data — and the backup tools are host-side.

## Features

- **Layered routing flow** — the real topology from NanoClaw wiring and
  destinations: channels → primary agents → agent links, with a clear working
  state per agent (tool + elapsed time, or Thinking/Responding), context bars
  and dotted bi-directional connections where each message travels as a blue
  dot from source to destination, hovers there, then fades.
- **KPI header + attention banner** — working agents, peak context, tokens and
  estimated cost today, host CPU/memory, a Decisions counter for everything
  waiting on a human (approvals, questions, new channel/sender requests),
  tool timeouts, context pressure and log errors. Banner actions stay
  read-only: pending-decision alerts open the **Needs you** dialog (title,
  choices, age, expiry, source, agent), agent alerts open the agent sheet, log
  alerts open Operations → Logs, and Details opens the Operations overview.
  Each notice has a **dismiss** (×) button that removes it from the
  banner on every screen pointed at this backend (stored host-side); dismissed
  notices stay listed under Operations → Overview → Alerts with a **dismissed**
  badge and a **Restore** button.
- **Exposure & access view** — unknown senders (`unregistered_senders`), open
  channels (`unknown_sender_policy = public`, marked with a warning dot on the
  flow and a banner alert when it is not the local CLI), roles/users and
  memberships. Operations → **Access** lists sender policies per channel and
  every unknown sender; the Overview shows an Exposure card.
- **Active work** — a compact strip under the live activity feed with one card
  per currently working agent: agent tile and name, tool icon/name (or
  Thinking / Responding), a live "what it is doing" line taken from the newest
  OpenCode assistant part (credential-redacted tool input like `Bash: …` /
  `Read: <path>`, assistant text or reasoning) with the latest inbound request
  underneath (eligible task and agent-to-agent asks included; session title
  remains the fallback), and tool elapsed time. Cards
  appear left-to-right, top-to-bottom, fade in quickly, fade out slower when
  the task ends (the remaining cards reflow at once), and open the agent sheet
  on click. On the wallboard the strip reserves one card row by default
  (3 cards on a 1080p TV) and grows a row at a time as more tasks are active
  (capped at 3 rows / 45vh, then scrolls), shrinking back as tasks finish;
  below `lg` it stacks under the feed.
- **Live activity feed** — messages, replies, tool calls, approvals and errors,
  filterable by All / Messages / Tools / Alerts. Consecutive identical messages
  collapse into one row with a `(nn)` repeat counter (a different message breaks
  the run and restarts the counter). Click a recurring message and choose
  **Add alias** to show every occurrence of that exact text as a short label in
  the stream; substituted messages offer **Edit / remove alias**.
- **Hygiene** — last full backup age, circuit-breaker trips, error-log size and
  recent error lines, upgrade/schema/onecli versions, and per-agent config drift
  (`groups/<folder>/container.json` vs the DB). Operations → Overview shows a
  **Hygiene** card; drifted agents get a badge in the sheet.
- **Delivery & schedule today** — per-day outbound delivery counts and success
  rate, average delivery latency, turn latency p50/p95, queued scheduled wakes
  and recurring tasks (Operations → Overview), per-agent scheduled/next-wake/
  retry counts in the agent sheet, a header wake chip when the next wake is
  within the hour, and an attachment count on activity rows.
- **Agent drill-down** — click any agent for state, session, model, skills,
  token/context usage, **what it is working on** (latest request first, then
  live work excerpt; session title fallback, compaction state), memory size,
  recent messages, per-agent
  container log tail and the latest tool output.
- **Operations view** — read-only tabs for Overview (host, sessions, channels,
  agents, alerts, hygiene, delivery), Access (sender policies, unknown
  senders), Usage (per-agent and per-model), Configuration markdown browser,
  Logs tail and backup CLI instructions.
- **Token, context and cost usage** — incremental reader for OpenCode session
  databases and Claude-style JSONL, with recorded costs or an editable pricing
  estimate. Never presented as a bill.
- **Flat light + dark theme** — Tailwind CSS v4, shadcn/ui primitives,
  uniform 1px state-colour card borders, self-hosted Geist fonts; no CDN.
- **Docker + public demo mode** — mock `default`/`demo` profiles, a
  proxy-only demo compose override and a CI-gated sync script.

## Tech stack

| Layer | Tools |
|---|---|
| Backend | Python 3.11+, FastAPI, Uvicorn, Pydantic Settings, stdlib `sqlite3`, structlog |
| Frontend | React 19, TypeScript 7, Vite 8, Tailwind CSS 4, shadcn/ui + Radix primitives, lucide-react |
| Data | Read-only SQLite (`data/v2.db`, session `inbound/outbound.db`, OpenCode `opencode.db`), JSONL, log tail |
| Tests | pytest (backend), Vitest + Testing Library (frontend), Playwright (manual browser QA) |
| Delivery | Docker + Docker Compose, nginx (static SPA + `/ws` + `/api` proxy) |

## Quick start

### Prerequisites

- Python **3.11+**
- Node **22.23.2** — `scripts/install_dashboard.sh` downloads it into
  `.tools/node`; no system Node upgrade is required
- macOS or Linux

### Install and run (mock demo data)

```bash
git clone https://github.com/niels-emmer/nanoclaw-dashboard.git
cd nanoclaw-dashboard
./scripts/install_dashboard.sh
```

The install script creates `.venv`, installs backend and frontend
dependencies, vendors Node 22.23.2 into `.tools/node`, and runs the backend
tests plus frontend lint/build. Then start two terminals:

```bash
# Terminal 1 — backend on :8000 (mock demo profile)
source .venv/bin/activate
cd backend
NANOCLAW_MOCK_PROFILE=demo uvicorn app.main:app --reload --port 8000

# Terminal 2 — frontend on :5173, from the repo root
export PATH="$PWD/.tools/node/bin:$PATH"
cd frontend
npm run dev
```

Open **<http://localhost:5173>**. Vite proxies `/api` and `/ws` to
`http://localhost:8000`.

**Verify:**

```bash
curl -s http://localhost:8000/health
# {"status":"ok","source":"mock","schema_version":"1.8.0"}
```

The header should show a **Mock data** badge and the routing flow should
render with live activity streaming in.

### Manual setup (without the install script)

```bash
# Backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
cd backend && pytest

# Frontend (Node 22.23.2 on PATH)
npm --prefix frontend ci
```

Then use the same two-terminal run commands as above.

## Docker

```bash
cp .env.example .env
docker compose up --build -d
```

- Frontend: <http://localhost:4173>
- Backend health: <http://localhost:8000/health>
- API reference: [API.md](API.md) · live OpenAPI at <http://localhost:8000/openapi.json>

The default `.env.example` runs the mock profile and needs no NanoClaw
checkout. For live mode set `NANOCLAW_ENABLED=true` and
`NANOCLAW_HOST_DATA=/absolute/path/to/nanoclaw` (mounted read-only at
`/nanoclaw`). The frontend nginx proxies `/ws/` and `/api/` to the backend.
Compose also mounts `${NANOCLAW_HOST_STATE:-./state}` writable at `/data` for
the dashboard's own UI state (`ui-state.json`: aliases, theme + dismissed
notices) — never the NanoClaw tree. The public demo override keeps the state
file disabled, so demo UI state stays in the browser.

### Public demo instance

The self-contained demo override removes host ports and the NanoClaw mount and
attaches the frontend to an external reverse-proxy network:

```bash
docker compose -f docker-compose.yml -f docker-compose.demo.yml up --build -d
```

It requires `NANOCLAW_PROXY_NETWORK` (and, for a public domain,
`NANOCLAW_ALLOWED_ORIGINS`) in the host's gitignored `.env`. See
[docs/DEMO.md](docs/DEMO.md) for the full guide and the CI-gated
`scripts/sync_demo.sh` sync workflow.

## Configuration

Copy `.env.example` to `.env`; all backend settings use the `NANOCLAW_` prefix.
Host-specific values stay in the gitignored `.env` and are never committed.

| Variable | Default | Purpose |
|---|---|---|
| `BACKEND_PORT` | `8000` | Published backend port (Compose) |
| `FRONTEND_PORT` | `4173` | Published frontend port (Compose) |
| `VITE_BACKEND_WS_URL` | empty | Override WebSocket URL baked at frontend build time; blank = same-origin `/ws/events` |
| `NANOCLAW_ENABLED` | `false` | `true` = live read-only NanoClaw source; `false` = mock source |
| `NANOCLAW_ROOT` | `~/nanoclaw` | NanoClaw checkout read by the backend when run directly (Compose overrides it to `/nanoclaw`) |
| `NANOCLAW_MOCK_PROFILE` | `default` | Mock content profile: `default` or `demo` |
| `NANOCLAW_APP_NAME` | `Nanoclaw Dashboard Backend` | FastAPI/OpenAPI title (optional) |
| `NANOCLAW_POLL_INTERVAL_MS` | `1000` | Source poll and snapshot cadence (200–10000 ms) |
| `NANOCLAW_BACKUP_STALE_DAYS` | `7` | Alert when the newest full backup in `data/backups/` is older than this |
| `NANOCLAW_MAX_CLIENTS` | `50` | Maximum concurrent WebSocket clients |
| `NANOCLAW_EVENT_BUFFER_SIZE` | `100` | Activity frames buffered for reconnecting clients (0–500) |
| `NANOCLAW_ALLOWED_ORIGINS` | empty | Comma-separated explicit browser origins; blank = same-host LAN origins only. Public demos must list their domain |
| `NANOCLAW_PRICING_FILE` | unset | JSON override for model pricing and context limits (see `backend/app/pricing.py`) |
| `NANOCLAW_LOGS_FILE` | `<root>/logs/nanoclaw.log` | Log file tailed by the live source |
| `NANOCLAW_HOST_DATA` | `.` | Host path mounted read-only at `NANOCLAW_CONTAINER_DATA`; point at your NanoClaw checkout for live Compose mode |
| `NANOCLAW_CONTAINER_DATA` | `/nanoclaw` | In-container mount path for the NanoClaw checkout |
| `NANOCLAW_HOST_STATE` | `./state` | Host path mounted writable at `/data` for dashboard UI state (aliases, theme, dismissed notices); never the NanoClaw tree |
| `NANOCLAW_STATE_FILE` | unset (Compose: `/data/ui-state.json`) | Backend JSON file storing host-level UI state; unset disables it (browser-only) |
| `NANOCLAW_PROXY_NETWORK` | empty | External reverse-proxy Docker network name (demo override only) |

The backup CLI reads `NANOCLAW_BACKUP_PASSPHRASE` for the encrypted `env`
category (see [docs/BACKUP.md](docs/BACKUP.md)).

## Usage

- **Display mode** (default): 1080p wallboard with the routing flow and live
  activity feed. Below 1024 px wide (phone, portrait tablet) the page switches
  to a scrollable single column — the routing flow renders at a readable fixed
  scale (`0.9`) and pans horizontally instead of shrinking to fit, and the feed
  is capped at `70dvh` with its own scroll. Widescreen displays (≥ 1024 px,
  including 1080p and 720p TVs) keep the fixed, never-scrolling layout.
  Click an agent or feed item to inspect it. Consecutive
  identical feed entries are collapsed into one row suffixed with `(nn)` (the
  run length); an intervening different entry starts a new run. In a feed item's
  dialog, **Add alias** replaces every message with that exact text in the live
  stream; expand a substituted message for **Edit / remove alias**. With a host
  state file configured (Compose sets `NANOCLAW_STATE_FILE`), aliases, the
  light/dark theme and dismissed banner notices are stored host-level via
  `GET`/`PATCH /api/ui-state` and other screens pick them up within 30 s;
  otherwise (and as a cache) they live in browser `localStorage`
  (`nanoclaw-aliases`, `nanoclaw-theme`, `nanoclaw-dismissed-alerts`). No
  NanoClaw data is written and there is no telemetry schema change.
- **Operations**: use the **Operations** button in the header for read-only
  Overview, Access, Usage, Configuration, Logs and Backup tabs (the Backup tab
  is hidden on the compact layout below 1024 px).
- **Query the API**:

```bash
curl -s http://localhost:8000/health
# {"status":"ok","source":"mock","schema_version":"1.8.0"}

curl -s http://localhost:8000/api/state | head -c 200
# {"schema_version":"1.8.0","generated_at":"...","source":{"mode":"mock","ok":true,...

curl -s "http://localhost:8000/api/logs?limit=20&level=ERROR"
```

The full HTTP and WebSocket contract lives in [API.md](API.md).

## Connect to a real NanoClaw install

Point the backend at a read-only NanoClaw checkout:

```ini
NANOCLAW_ENABLED=true
NANOCLAW_HOST_DATA=/absolute/path/to/nanoclaw   # Compose bind source
NANOCLAW_ROOT=/absolute/path/to/nanoclaw        # when running backend directly
```

| Source | What it reads |
|---|---|
| `data/v2.db` | agent groups, container configs (incl. effort, MCP server **names**, mount paths), sessions, messaging groups/wirings (incl. `unknown_sender_policy`), agent destinations, every human-blocking queue (pending approvals, questions, channel/sender approvals), unknown senders, roles/users/memberships |
| `data/v2-sessions/*/*/opencode-xdg/ssh-mcp/audit.log` | ssh-mcp command audit: allow/deny counts today plus the last command (credential patterns redacted) |
| `data/v2-sessions/*/*/{inbound,outbound}.db` | messages, processing claims, tool state, delivery failures, heartbeats |
| `.../opencode-xdg/opencode/opencode.db` + `.claude-shared/projects/**/*.jsonl` | today's tokens/cost/context window, live turn state (running tool, thinking/responding) and the work excerpt (newest assistant tool input / text / reasoning) |
| `logs/nanoclaw.log` | log tail and recent error alerts |
| `logs/groups/<folder>/container.log*` | per-agent container log tail (AgentSheet) |
| `.../opencode-xdg/opencode/tool-output/*` | latest tool output excerpt per agent (AgentSheet) |
| `groups/<folder>/memory/**` | agent memory file count + last-updated |
| `package.json`, `/proc` | NanoClaw version, CPU, memory, disk, uptime |
| `data/circuit-breaker.json`, `data/upgrade-state.json`, `versions.json`, `data/backups/`, `logs/nanoclaw.error.log` | instance hygiene: breaker trips, upgrade version, onecli versions, backup age, error-log size/recent errors |
| `data/v2.db` `schema_version` | applied schema version |
| `groups/<folder>/container.json` | on-disk agent config compared with the DB for drift |

If the live source cannot be opened (missing database or required tables),
`/health` reports `degraded`, the snapshot source is `unavailable`, and the UI
shows an explicit error banner — it does **not** show mock agents.

**Usage and cost:** tokens come from assistant messages in OpenCode session
databases and Claude-style JSONL. Context % is the latest assistant turn's
context tokens against the configured limit. Cost uses OpenCode's recorded cost
where available, otherwise an estimate from `backend/app/pricing.py` (USD per
million input/output/cache-read/cache-write tokens, overridable via
`NANOCLAW_PRICING_FILE`). Harnesses without those records show “—”. It is not a
bill.

## Backups (host-side CLI)

Backup/restore is **not exposed over HTTP**. Run the CLI on the NanoClaw host
from the backend virtualenv:

```bash
cd backend
python -m app.backup.cli create \
  --root ~/nanoclaw --backup-dir ~/nanoclaw-backups \
  --categories agents,memory

python -m app.backup.cli list --backup-dir ~/nanoclaw-backups
python -m app.backup.cli plan --root ~/nanoclaw --backup-dir ~/nanoclaw-backups <backup-id>
python -m app.backup.cli restore-script --backup-dir ~/nanoclaw-backups <backup-id> --output restore.sh
```

Restore scripts run on the NanoClaw host (`bash restore.sh plan|import|restore`).
Categories: `full, agents, orchestrator, channels, users, memory, tasks, env,
history`; `env` encrypts `.env` and needs `NANOCLAW_BACKUP_PASSPHRASE` or an
interactive prompt. See [docs/BACKUP.md](docs/BACKUP.md).

## Security

- Trusted-LAN / VPN only, no authentication: the stream exposes agent messages,
  config markdown and log lines to anyone who can reach the port.
- Read-only NanoClaw access: telemetry is GET + WebSocket only. The single
  write route is `PATCH /api/ui-state`, which stores the dashboard's own UI
  preferences (activity aliases, theme, dismissed banner notices) in
  `NANOCLAW_STATE_FILE` (Compose mounts `./state` at `/data`); it is
  origin-checked, JSON-only, size-limited, and never touches the NanoClaw
  mount. The public demo disables the state file, so the route returns 503 and
  UI preferences stay in browser `localStorage`.
- Origin validation allows loopback / private-LAN origins only (or the explicit
  `NANOCLAW_ALLOWED_ORIGINS` allowlist); public hostnames are rejected even when
  `Origin` matches `Host`, which blocks DNS-rebinding pages.
- No secrets are built into the frontend bundle; the shipped nginx config uses
  a self-only CSP (no CDN).
- See [SECURITY.md](SECURITY.md),
  [docs/threat-models/2026-12-31.md](docs/threat-models/2026-12-31.md) and
  [docs/threat-models/2027-01-02-ui-state.md](docs/threat-models/2027-01-02-ui-state.md).

## Repository structure

```
nanoclaw-dashboard/
├── backend/
│   ├── app/                  # FastAPI app, protocol models, security, pricing
│   │   ├── telemetry/        # mock source + live nanoclaw readers
│   │   └── backup/           # backup/restore library + host-side CLI
│   ├── tests/                # pytest suite with synthetic nanoclaw fixture
│   └── requirements.txt      # exact-pinned Python deps
├── frontend/
│   ├── src/
│   │   ├── components/ui/    # shadcn/ui primitives
│   │   ├── components/display/ # header, banner, routing flow, feed, active work, dialogs, sheet
│   │   ├── components/ops/   # Operations dialog
│   │   ├── hooks/            # WS stream, theme, aliases, dismissed notices, fetch, layout
│   │   └── lib/              # flow routing, active-work items, aliases, types, formatting
│   ├── nginx.conf            # static SPA + /ws + /api proxy + CSP
│   └── package.json
├── docs/                     # ARCHITECTURE, DEMO, BACKUP, ADRs, threat models, screenshots
├── scripts/                  # install, demo sync, README check, wiki sync, repo id
├── docker-compose.yml        # backend + frontend stack
├── docker-compose.demo.yml   # proxy-only mock demo override
├── API.md / ARCHITECTURE docs / SECURITY.md / THIRD_PARTY.md / CHANGELOG.md
├── .env.example              # configuration template (copy to .env)
└── AGENTS.md                 # repo conventions for coding agents
```

## Scripts

| Command | What it does |
|---|---|
| `./scripts/install_dashboard.sh` | One-shot local setup: venv, vendored Node 22.23.2, deps, backend tests, frontend lint/build |
| `./scripts/sync_demo.sh` | CI-gated update of a demo host checkout to `origin/main` with rebuild, health check and rollback |
| `./scripts/sync_wiki.sh` | Mirror `docs/` to the GitHub Wiki |
| `./scripts/repo_id.sh` | Resolve the GitHub owner/repo identifier |
| `scripts/check-readme.sh` | Structural README check (sections, links, placeholders) |
| `npm run dev` (frontend) | Vite dev server on `:5173` |
| `npm run build` (frontend) | TypeScript check + production bundle |
| `npm run lint` (frontend) | oxlint |
| `npm test` (frontend) | Vitest suite |
| `npm run preview` (frontend) | Serve the built bundle locally |
| `cd backend && pytest` | Backend test suite |
| `cd backend && python -m app.backup.cli …` | Host-side backup/restore CLI |

## Testing

```bash
cd backend && pytest
cd frontend && npm run lint && npm run build && npm test
bash scripts/check-readme.sh
```

- **Backend** covers routes/origin rules, WebSocket frames, the UI-state store
  (aliases, theme, dismissed notices), mock (incl. concurrent working agents)
  and fixture-backed live sources, schema guard, the live OpenCode turn-state
  and work-excerpt reader, usage readers, log tailer, pricing and the backup
  library/CLI.
- **Frontend** covers the flow layout/routing geometry, active-edge
  highlighting, active-work cards (derivation, fade/reflow), activity filters
  and aliases (hook, substitution, dialog editor), dismissed banner notices
  (banner dismiss, Operations restore, host sync), header, attention banner
  and theme hook.
- **CI** (`.github/workflows/ci.yml`) runs backend tests, frontend lint/build/
  tests and the README check on every push and PR; the Security workflow runs
  `pip-audit`, `npm audit --audit-level=high` and TruffleHog secret scanning.
- Browser QA is done manually with Playwright against the demo profile at
  1920×1080 and 1280×720 in both themes; below 1024 px check a phone viewport
  (e.g. 390×844) for page scroll, flow panning and the capped feed.

## Deployment

- **Live wallboard (trusted LAN/VPN):** on the host, `git pull origin main &&
  docker compose up --build -d`. Verify `curl http://127.0.0.1:8000/health`
  reports `source: live` and the frontend loads on `:4173`.
- **Public demo:** the demo host runs `scripts/sync_demo.sh` on a 10-minute
  cron; it deploys only after the required CI checks are green, verifies health
  and the frontend title, and rolls back on failure. See [docs/DEMO.md](docs/DEMO.md).
- **Releases:** pushed `v*` tags create a GitHub Release (`.github/workflows/release.yml`);
  see [CHANGELOG.md](CHANGELOG.md).

## Troubleshooting

- **Live mode shows “Unavailable”** — check `NANOCLAW_ROOT` / `NANOCLAW_HOST_DATA`
  points at a NanoClaw checkout with `data/v2.db`, and that the read-only mount
  includes required tables. `curl http://localhost:8000/health` reports
  `degraded` with the source mode.
- **Public demo WebSocket closes with 4003** — the browser origin is not
  allowed. Set `NANOCLAW_ALLOWED_ORIGINS=https://your-demo-domain` in the host
  `.env` and restart the stack.
- **`npm` / `vite` fails with an unsupported Node version** — use the vendored
  Node: `export PATH="$PWD/.tools/node/bin:$PATH"`.
- **Port already in use** — change `BACKEND_PORT` / `FRONTEND_PORT` in `.env`
  for Compose, or the `--port` flags for local dev.
- **Mock mode shows no usage data** — mock profiles emit synthetic usage;
  live usage requires OpenCode session DBs or Claude-style JSONL for today, so
  idle or other-harness agents show “—”.

## Documentation map

| Document | Purpose |
|---|---|
| [API.md](API.md) | HTTP endpoints, WebSocket frames, snapshot schema |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Design, data flow, routing layout, security |
| [docs/DEMO.md](docs/DEMO.md) | Self-contained demo deployment + sync workflow |
| [docs/BACKUP.md](docs/BACKUP.md) | Host-side backup/restore CLI |
| [docs/decision-log.md](docs/decision-log.md) | Architecture Decision Records |
| [docs/threat-models/2026-12-31.md](docs/threat-models/2026-12-31.md) | STRIDE analysis of the read-only dashboard surface |
| [docs/threat-models/2027-01-02-ui-state.md](docs/threat-models/2027-01-02-ui-state.md) | Host-level UI state (`PATCH /api/ui-state`) threat model |
| [frontend/README.md](frontend/README.md) | Frontend-specific notes |
| [SECURITY.md](SECURITY.md) | Reporting and security controls |
| [THIRD_PARTY.md](THIRD_PARTY.md) | Dependency ledger |
| [CHANGELOG.md](CHANGELOG.md) | Release history |
| [AGENTS.md](AGENTS.md) | Repo conventions for coding agents |

## Contributing & license

PRs welcome — run the checks above before opening one. See
[CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
MIT licensed; see [LICENSE](LICENSE).
