# Nanoclaw Dashboard

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-blue?logo=python)](backend/pyproject.toml)
[![Node 22.23.2](https://img.shields.io/badge/Node-22.23.2-blue?logo=node.js)](frontend/package.json)

Read-only, single-screen observability wallboard for **NanoClaw**: see what your
agents are doing right now, who is delegating to whom, what it costs, and what
needs attention — on one 1080p display, in light or dark.

<p align="center">
  <img src="docs/screenshot.png" alt="Nanoclaw Dashboard dark theme" width="720" />
  <br />
  <em>Dark theme · mock demo data</em>
</p>

<p align="center">
  <img src="docs/screenshot-light.png" alt="Nanoclaw Dashboard light theme" width="720" />
  <br />
  <em>Light theme · mock demo data</em>
</p>

## Features

- **Layered routing flow** — the real topology: human channels (WhatsApp, Matrix,
  Mobile, CLI, …) → primary agents → agent-to-agent links, with live tool state,
  context bars and activity pulses. No guessed “orchestrator”.
- **KPI header** — active agents, peak context usage, tokens today, estimated
  cost today, host CPU/memory, clock and connection state.
- **Attention banner** — pending approvals, stale heartbeats, context pressure
  (≥85%) and recent log errors surface without cluttering the wall.
- **Live activity feed** — questions, replies, tool calls, approvals and errors,
  filterable by All / Messages / Tools / Alerts.
- **Agent drill-down** — click any agent to inspect state, session, model,
  skills, token/context usage and recent messages.
- **Operations view** — on-demand full-screen tabs: Overview (host, sessions,
  channels, agents), Usage (tokens, context, estimated $), Configuration
  (markdown browser), Logs (tail + level filter), Backup instructions.
- **Real token & context usage** — incremental tail of Claude-style session
  JSONL, costed against an editable pricing table. Clearly labelled as an estimate.
- **Light + dark flat theme** — Tailwind v4 + shadcn/ui components, self-hosted
  Geist fonts, no CDN.
- **Read-only by design** — no write endpoints, no secrets in the bundle; the
  nanoclaw mount is read-only. Mock mode is clearly labelled and live failure
  never silently falls back to fake data.
- **Docker / demo profiles** — mock `default` and `demo` profiles for local
  development and a self-contained public demo.

## Quick Start

```bash
./scripts/install_dashboard.sh
```

Then run the backend and frontend in two terminals:

```bash
# Terminal 1 — backend (mock demo profile by default)
source .venv/bin/activate
cd backend
NANOCLAW_MOCK_PROFILE=demo uvicorn app.main:app --reload --port 8000

# Terminal 2 — frontend
cd frontend
npm run dev
```

Open **http://localhost:5173**. The Vite dev server proxies `/api` and `/ws` to
`http://localhost:8000`, so no env vars are needed.

### Manual setup

```bash
# Backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
cd backend && pytest

# Frontend (Node 22.23.2)
npm --prefix frontend ci
npm --prefix frontend run dev
```

Prerequisites: Python 3.11+, Node 22.23.2. The install script vendors Node into
`.tools/node`.

## Docker

```bash
cp .env.example .env
docker compose up --build
```

- Frontend: <http://localhost:4173>
- Backend health: <http://localhost:8000/health>
- API docs: [API.md](API.md) · live OpenAPI at <http://localhost:8000/openapi.json>

The frontend nginx proxies `/ws/` and `/api/` to the backend. Adjust ports in
`.env`.

### Demo instance

For a self-contained public demo with no nanoclaw host:

```bash
docker compose -f docker-compose.yml -f docker-compose.demo.yml up --build -d
```

Exposes only the frontend on an external proxy network (`NANOCLAW_PROXY_NETWORK`
in the host's gitignored `.env`); no host ports, no nanoclaw mount. The demo
host can stay in sync with `main` via `scripts/sync_demo.sh` (CI-gated,
rollback on failed health check). See [docs/DEMO.md](docs/DEMO.md).

## Connect to a real NanoClaw install

Enable live mode and point the backend at your nanoclaw checkout (read-only):

```ini
NANOCLAW_ENABLED=true
NANOCLAW_ROOT=/absolute/path/to/nanoclaw
```

The backend mounts/reads:

| Source | What it reads |
|---|---|
| `data/v2.db` | agent groups, container configs, sessions, messaging groups/wirings, agent destinations, pending approvals |
| `data/v2-sessions/*/*/{inbound,outbound}.db` | messages, tool state, processing acks, delivery failures, heartbeats |
| `.../opencode-xdg/opencode/opencode.db` + `.claude-shared/projects/**/*.jsonl` | today's token usage, cost and current context window (OpenCode DB + Claude-style JSONL) |
| `logs/nanoclaw.log` | log tail + recent error alerts |
| `package.json`, `/proc` | nanoclaw version, CPU, memory, disk, uptime |

If the live source cannot be opened (missing DB, missing required tables),
`/health` reports `degraded`, the snapshot source is `unavailable`, and the UI
shows an explicit error banner — it does **not** show mock agents.

Optional settings: `NANOCLAW_ALLOWED_ORIGINS` (comma-separated explicit browser
origins; blank = same-host LAN only), `NANOCLAW_PRICING_FILE`,
`NANOCLAW_LOGS_FILE`, `NANOCLAW_POLL_INTERVAL_MS`. See [.env.example](.env.example)
and [API.md](API.md).

### Usage & cost estimate

Token counts come from assistant messages in OpenCode session DBs
(`opencode.db`) and Claude-style session JSONL files. Context % is the latest
assistant turn's context tokens against the configured context limit. Cost uses
OpenCode's recorded cost when present, otherwise it is an **estimate** from
`backend/app/pricing.py` (USD per million input/output/cache-read/cache-write
tokens, overridable via `NANOCLAW_PRICING_FILE`). Groups using harnesses without
those records show “—”. It is not a bill.

## Backups (host-side CLI)

Backup/restore is **not exposed over HTTP** anymore. It lives in the backend
library with a CLI you run on the nanoclaw host, from the backend virtualenv:

```bash
cd backend
python -m app.backup.cli create \
  --root ~/nanoclaw --backup-dir ~/nanoclaw-backups \
  --categories agents,memory

python -m app.backup.cli list --backup-dir ~/nanoclaw-backups
python -m app.backup.cli plan --root ~/nanoclaw --backup-dir ~/nanoclaw-backups <backup-id>
python -m app.backup.cli restore-script --backup-dir ~/nanoclaw-backups <backup-id> --output restore.sh
```

Restore scripts run on the nanoclaw host (`bash restore.sh plan|import|restore`).
Categories: `full, agents, orchestrator, channels, users, memory, tasks, env,
history`; the `env` category encrypts `.env` and needs a passphrase via
`NANOCLAW_BACKUP_PASSPHRASE` or an interactive prompt. Full details:
[docs/BACKUP.md](docs/BACKUP.md).

## Security

- Trusted-LAN / VPN only, no authentication: the stream exposes agent messages,
  config markdown and log lines to anyone who can reach the port.
- Read-only API: no POST/PUT/PATCH/DELETE routes; no writable mounts in Compose.
- Origin validation allows loopback / private-LAN origins only (or the explicit
  `NANOCLAW_ALLOWED_ORIGINS` allowlist); public hostnames are rejected even when
  `Origin` matches `Host`.
- No secrets are built into the frontend bundle; CSP is self-only (no CDN).
- See [SECURITY.md](SECURITY.md) and
  [docs/threat-models/2026-12-31.md](docs/threat-models/2026-12-31.md).

## Project layout

```
backend/app/
  main.py                 FastAPI app, lifespan loop, read-only routes, WS
  config.py               NANOCLAW_* settings
  security.py             strict origin validation
  events.py               snapshot + activity hub
  models.py               protocol models (schema 1.1.0)
  pricing.py              model pricing + context limits
  telemetry/
    base.py               TelemetrySource interface + UnavailableSource
    mock.py               mock source (default / demo profiles)
    nanoclaw/
      source.py           live source, session watchers, topology, alerts
      central.py          read-only v2.db reader + schema probe
      usage.py            incremental JSONL token/context tracker
      logs.py             log tailer
      host.py             /proc + version metrics
      config_files.py     allow-listed config markdown reader
  backup/                 backup/restore library + host-side CLI
frontend/src/
  components/ui/          shadcn/ui primitives
  components/display/     DisplayHeader, AttentionBanner, RoutingFlow, ActivityFeed, AgentSheet
  components/ops/         OpsDialog (Overview, Usage, Configuration, Logs, Backup)
  hooks/                  useDashboardStream, useTheme, useFetchJson, ...
  lib/                    flowLayout, types, format, channels, activityMeta
  index.css               Tailwind v4 + light/dark design tokens
docs/
  ARCHITECTURE.md         system design + data flow
  BACKUP.md               host-side backup/restore reference
  decision-log.md         ADRs
  threat-models/          STRIDE analyses (latest: 2026-12-31)
  DEMO.md                 demo deployment guide
```

## Checks

```bash
cd backend && pytest
cd frontend && npm run lint && npm run build && npm test
```

Docker Compose smoke check: `docker compose config` and
`docker compose -f docker-compose.yml -f docker-compose.demo.yml config`.

## Documentation map

| Document | Purpose |
|---|---|
| [API.md](API.md) | HTTP endpoints, WebSocket frames, snapshot schema |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Design, data flow, routing layout, security |
| [docs/BACKUP.md](docs/BACKUP.md) | Host-side backup/restore CLI |
| [docs/DEMO.md](docs/DEMO.md) | Self-contained demo deployment |
| [docs/decision-log.md](docs/decision-log.md) | Architecture Decision Records |
| [docs/threat-models/2026-12-31.md](docs/threat-models/2026-12-31.md) | Current STRIDE analysis |
| [SECURITY.md](SECURITY.md) | Reporting and security controls |
| [THIRD_PARTY.md](THIRD_PARTY.md) | Dependency ledger |
| [CHANGELOG.md](CHANGELOG.md) | Release history |
| [AGENTS.md](AGENTS.md) | Repo conventions for coding agents |

## Contributing & license

PRs welcome — run the checks above before opening one. See
[CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
MIT licensed; see [LICENSE](LICENSE).
