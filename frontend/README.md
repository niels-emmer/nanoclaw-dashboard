# Nanoclaw Dashboard – Frontend

Vite + React + TypeScript SPA for the read-only NanoClaw wallboard. It renders
the KPI header, dismissible attention banner, layered routing flow, filterable
live activity feed with the active-work strip underneath, agent drill-down
sheet and the Operations dialog (overview, usage, config browser, logs, backup
CLI instructions).

Built with Tailwind CSS v4, shadcn/ui primitives (`src/components/ui`), Radix
primitives, self-hosted Geist fonts and lucide icons. Light/dark tokens live in
`src/index.css`.

## Commands

```bash
# Install dependencies (Node 22.23.2; the repo install script vendors it under .tools/node)
npm ci

# Dev server: proxies /api and /ws to http://localhost:8000
npm run dev

# Checks
npm run lint
npm run build
npm test
```

Set `VITE_BACKEND_WS_URL` only when the WebSocket lives on another origin; by
default the SPA connects to same-origin `/ws/events` (Vite dev proxy in dev,
nginx in Docker).

## Layout

- `src/components/display/` — `DisplayHeader`, `AttentionBanner` (per-notice
  dismiss), `RoutingFlow`, `ActivityFeed`, `ActiveWork` (auto-height cards),
  `ActivityDialog`, `AgentSheet`, `NeedsYouDialog`
- `src/components/ops/OpsDialog.tsx` — Overview, Access, Usage, Configuration, Logs, Backup tabs
- `src/components/ui/` — shadcn/ui primitives (button, badge, card, tabs, sheet, dialog, …)
- `src/lib/` — `types.ts` (mirrors `backend/app/models.py`, schema `1.7.0`),
  `flowLayout.ts` (pure layered routing layout), `activeWork.ts` (card
  derivation + tool/phase icons), `aliases.ts`, `uiState.ts` (host-synced UI
  state client), formatting, config
- `src/hooks/` — `useDashboardStream` (WS + `/api/state` seed), `useTheme`,
  `useAliases`, `useDismissedAlerts`, `useFetchJson`, `useElementSize`,
  `useCompactViewport`, `useNow`
- `src/test/` — Vitest setup, fixtures and component tests

See the root `README.md` and `docs/ARCHITECTURE.md` for the full picture.
