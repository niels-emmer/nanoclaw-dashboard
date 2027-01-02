# Visibility build-out — options 1–5

_Date: 2027-01-02. Executed unattended, one PR per option._

## Goal

Surface data that already exists on the read-only NanoClaw mount but the wallboard
does not yet use: pending human decisions (1), exposure / trust signals (2),
what an agent is actually working on (3), scheduling + delivery metrics (4), and
instance hygiene (5).

## Decisions (from the pre-build grill)

| Question | Decision |
|---|---|
| Live target | `office-pc` — nmoclaw data + deployed dashboard (192.168.101.251) |
| Local target | Mac docker-compose stack against the synced `~/nanoclaw` copy |
| Live → local | rsync `office-pc:/home/niels/nanoclaw/data/` into `~/nanoclaw/data/` before work starts |
| Pre-work backup | `python -m app.backup.cli create --root ~/nanoclaw --backup-dir ~/nanoclaw-backups --categories full` |
| Landing | 5 PRs, one per option, merged in order 1 → 5 |
| Protocol version | minor bump per PR (1.2.0 → 1.3.0 → 1.4.0 → 1.5.0 → 1.6.0 → 1.7.0), `models.py` + `types.ts` + ADR each |
| Wall density | attention banner + header counters; detail in dialogs / Operations |
| PII | masked on the wall (handles/initials), full identity only inside on-demand dialogs |
| Mock | full realistic mock data for every new field (demo parity) |
| Execution | straight through unattended, stopping only on a blocker |

## Invariants (unchanged)

- Backend stays **read-only** against the NanoClaw mount; the only write route stays
  `PATCH /api/ui-state`.
- No new dependencies.
- Every PR: `pytest`, `npm run lint`, `npm run build`, `npm test`, then
  `browser-qa-mcp` (`inspect_page` → `a11y` → `screenshot`/`run_flow`) on the local
  stack at 1920×1080 and 1280×720, light + dark, before merge.
- Each PR ends with: merge to `main` (CI green), local `docker compose up --build -d`
  against the synced data, live-data smoke test, `blackbox.record_change`.
- New signals never render raw secrets: `container_configs.mcp_servers` is reduced to
  **server names only**; credential-looking files are reported by existence only.
- `mock.py`, `docs/API.md`, `README.md`, `docs/ARCHITECTURE.md`, `CHANGELOG.md`,
  `docs/decision-log.md` and the threat-model data inventory are updated per PR.

---

## PR 1 — "Needs you": pending human decisions (schema 1.3.0)

Read every human-blocking queue, not just `pending_approvals`.

**Backend**
- `central.py`: also read `pending_questions`, `pending_channel_approvals`,
  `pending_sender_approvals`; extend `pending_approvals` with `payload`,
  `options_json`, `expires_at`, `channel_type`.
- `models.py`: new `PendingDecision` (`id`, `kind` = `approval|question|channel|sender`,
  `title`, `detail`, `agent_id`, `created_at`, `expires_at`, `options: list[str]`,
  `source`, `blocking` derived) + `DashboardSnapshot.pending`.
- `source.py`: build `pending`; alert `pending-decisions` (severity error when any
  item is older than 24 h, warning otherwise) with masked detail; new activity
  events (kind `approval` / new `question`) for each newly seen item.
- `mock.py`: 3–4 realistic pending items across all kinds.

**Frontend**
- Header KPI/counter: "Decisions" with count (warning colour when > 0).
- Attention banner: pending-decisions alert with "Review" → new **Needs you**
  dialog listing all decisions: kind badge, title, options, age, expiry
  countdown, agent link.
- Masking: `maskIdentity()` in `lib/format.ts` (wall + banner); full identity in
  the dialog.

**Tests**: fixture rows for all four tables; snapshot test; alert severity test;
dialog render test; mock parity test; masked-render assertion.

**Acceptance**: with live data the banner shows 11 pending decisions (9 channel +
2 questions), header counter matches, dialog opens, no raw phone number on the wall.

---

## PR 2 — Exposure & trust (schema 1.4.0)

**Backend**
- `central.py`: read `unregistered_senders`, `user_roles`, `user_dms`,
  `agent_group_members`, and the extra `messaging_groups` columns
  (`unknown_sender_policy`, `denied_at`, `is_group`, `instance`).
- `container_configs`: parse **`mcp_servers` keys only** (never env values),
  plus `additional_mounts`, `effort`.
- New `SshAuditReader` (per-session `opencode-xdg/ssh-mcp/audit.log`): counts of
  allowed/denied commands today + last command metadata; redact obvious secrets in
  command text before any REST payload ships.
- `models.py`: `AgentSnapshot.mcp_servers: list[str]`, `.mounts: list[str]`,
  `.effort`; `ChannelBucket.policy`, `.is_group`, `.instance`, `.open` (bool);
  new `ExposureSummary` (`unregistered_total`, `unregistered_recent_24h`,
  `unknown_sender_messages`, `open_channels`, `owners`, `users`);
  `DashboardSnapshot.exposure`.
- Alerts: `open-channel` (severity warning) and `unregistered-senders` when any
  sender has activity in the last 24 h.

**Frontend**
- Channel node badge for `open` channels; tooltip shows policy.
- Ops Overview: "Exposure" card (unregistered senders, open channels, owners) and
  a new **Access** tab (unregistered senders masked, memberships).
- AgentSheet: "Tools" row (MCP server names), "Mounts" row, "Remote commands"
  (ssh audit counts, last command).
- Masking everywhere on the wall.

**Acceptance**: live shows 12 unregistered senders / N opens channels in the card;
an open channel is visually marked in the routing flow; an agent with
`homeassistant`/`gmail` lists them in the sheet; no secret and no raw phone number
rendered.

---

## PR 3 — What an agent is working on (schema 1.5.0)

**Backend**
- `opencode_status.py`: also expose the newest `text` (or `reasoning`) part excerpt
  and `compaction` presence; keep it cheap (existing part query already loads rows).
- `source.py`: populate `AgentSnapshot.task_title` (OpenCode `session.title`),
  `.task_excerpt` (newest text part, ≤140 chars, redacted), `.compacting`; add
  `memory_files` / `memory_updated_at` from `groups/<folder>/memory/`.
- New per-agent log reader for `logs/groups/<folder>/container.log` (+ rotations) →
  `GET /api/agents/{id}/logs` (REST only).
- Per-agent latest OpenCode `tool-output` excerpt (≤400 chars, redacted) →
  `GET /api/agents/{id}/tool-output?`.
- `models.py` schema bump; `mock.py` parity.

**Frontend**
- Agent node / AgentSheet header: "working on <task_title>" + excerpt + compaction
  spinner state (`phase` or a dedicated badge).
- AgentSheet: new **Logs** block (per-agent container log tail) and **Last tool
  output** block.
- Kill any duplicated log fetch when the sheet is closed.

**Acceptance**: selecting a working agent shows its session title and excerpt from
live data; an agent with `container.log` shows the tail; compaction state visible
when present.

---

## PR 4 — Scheduling & delivery metrics (schema 1.6.0)

**Backend**
- `source.py`: from `messages_in` (`process_after`, `recurrence`, `series_id`,
  `status`, `tries`) compute per-agent `scheduled_pending`, `next_wake_at`,
  `recurring_tasks`; from `delivered` + `messages_out` compute delivery summary
  (delivered/failed today, success %, avg delivery latency); from
  `processing_ack.status_changed` vs inbound `timestamp` compute turn latency
  (median/p95 today); retries (`tries > 0`) count.
- `models.py`: `AgentSnapshot.scheduled_pending`, `.next_wake_at`,
  `.recurring_tasks`; `DashboardSnapshot.delivery` (`DeliverySummary`);
  `UsageSummary`/new `LatencySummary` (turn p50/p95).
- Attachments: count `inbox/`+`outbox/` dirs per session → `ActivityEvent.attachments`.
- `mock.py` parity; no new write paths.

**Frontend**
- Header: small "Next wake" chip (when < 60 min) — else in Ops.
- AgentSheet: "Scheduled" row (next wake, pending, recurring) + retries.
- Ops Overview: "Delivery today" card (success %, failed, p50/p95 latency).
- ActivityFeed: paperclip count when event has attachments.

**Acceptance**: live snapshot exposes next wake + recurring count from the 500+
recurrence rows; delivery card renders real numbers; nothing divides by zero on an
empty day.

---

## PR 5 — Instance hygiene (schema 1.7.0)

**Backend**
- Read `data/circuit-breaker.json`, `data/upgrade-state.json`, `versions.json`,
  `data/backups/` newest artifact, `logs/nanoclaw.error.log` size + recent error
  count, `groups/<folder>/container.json` vs `container_configs` (drift).
- `models.py`: `SystemHealth.circuit_breaker_at`, `.breaker_attempt`,
  `.backup_age_days`, `.error_log_bytes`, `.error_log_recent`; `InstanceInfo`
  `upgrade_version`, `schema_version`, `onecli_versions`;
  `AgentSnapshot.config_drift`.
- Alerts: `backup-stale` (> 7 days, configurable `NANOCLAW_BACKUP_STALE_DAYS`),
  `circuit-breaker` (any attempt in last 24 h), `version-drift`, config drift note.
- `mock.py` parity.

**Frontend**
- Ops Overview "Hygiene" card (backup age, breaker, error log, version/schema).
- AgentSheet: drift badge when `container.json` ≠ DB config.

**Acceptance**: live shows the real backup age and error-log numbers; a stale
backup surfaces in the banner; drift flag appears for the drifted agent(s).

---

## Execution checklist (per PR)

1. `git switch -c <type>/<slug> origin/main` from a freshly fetched trunk.
2. Backend + frontend changes; update mock.
3. `cd backend && pytest` — full suite.
4. `cd frontend && npm run lint && npm run build && npm test`.
5. Local stack: `docker compose up --build -d` against synced `~/nanoclaw`; drive
   `browser-qa-mcp` at 1920×1080 + 1280×720, light + dark, `a11y` included.
6. Docs: `API.md`, `README.md`, `docs/ARCHITECTURE.md`, `CHANGELOG.md`,
   `docs/decision-log.md` (ADR), threat-model inventory.
7. `/precommit`, commit with `[ai]` lifecycle body, push branch, open PR,
   wait for CI (`test-backend`, `build-frontend`, `test-frontend`, `deps-python`,
   `deps-node`, `secrets`), squash-merge, delete branch.
8. `git switch main && git pull --ff-only`.
9. Deploy local stack, smoke-test `/health` + frontend title, then
   `blackbox.record_change(kind="pr"|"deploy")`.
10. Next option.

## Stop conditions

- Live schema differs from the local fixture in a way that blocks the read.
- A gate (pytest / lint / build / test / browser-qa) fails twice on the same cause.
- A change would require writing to the NanoClaw tree or exposing a secret.
