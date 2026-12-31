# Host-side Backup & Restore

Backup/restore is a **host-only CLI**. The dashboard service is read-only and
exposes no backup endpoints, tokens, uploads or archive downloads. Run the CLI
on the nanoclaw host from the backend virtualenv (it needs read access to the
nanoclaw checkout and write access to the backup folder):

```bash
cd backend
python -m app.backup.cli --help
```

## Categories

| Category | Contents |
|---|---|
| `full` | Everything below + raw `data/v2.db` + `container/CLAUDE.md` (required for full `restore`) |
| `agents` | `agent_groups`, `container_configs`, `agent_destinations`, `agent_message_policies`, scoped roles/members, and `groups/<folder>/` config (optionally limited with `--agent-id`) |
| `orchestrator` | destinations, message policies, messaging groups/wirings, `user_dms`, orchestrator group folder |
| `channels` | messaging groups + wirings + `user_dms` |
| `users` | users, roles, group memberships |
| `memory` | `groups/*/memory/` trees |
| `tasks` | scheduled task rows from session mailboxes |
| `env` | `.env`, encrypted with `openssl enc -aes-256-cbc` (PBKDF2). **Requires a passphrase** (never stored plaintext) |
| `history` | `data/v2-sessions/` conversation history (opt-in) |

Agent backups are **configuration only**: working data (`work`/`repos`/
`projects`/`conversations`), transient dirs (`.pnpm-store`, `.claude-fragments`,
`.claude-shared`), build caches (`.next`, `dist`, `build`, `.cache`), symlinks and
files over 10 MiB are excluded; skipped files are listed in manifest `notes`.

## Create

```bash
python -m app.backup.cli create \
  --root ~/nanoclaw \
  --backup-dir ~/nanoclaw-backups \
  --categories agents,memory
```

For `env`, provide the passphrase via `NANOCLAW_BACKUP_PASSPHRASE` (or let it
prompt interactively):

```bash
NANOCLAW_BACKUP_PASSPHRASE='…' python -m app.backup.cli create \
  --root ~/nanoclaw --backup-dir ~/nanoclaw-backups --categories full,env
```

Output is JSON metadata (backup id, size, files, schema version, encrypted
flag, …) on stdout; structured logs go to stderr. Each backup writes:

- `backup-<timestamp>.tar.gz` — archive + `manifest.json` with per-file sha256
- `backup-<timestamp>.sh` — self-contained restore script for the host

Archives and scripts are written mode-restricted (`0600`/`0700`); the backup
folder is created `0700`.

## List

```bash
python -m app.backup.cli list --backup-dir ~/nanoclaw-backups
```

## Plan a restore

`plan` is a dry-run against the target checkout and prints a per-item conflict
plan (`create | skip | overwrite | replace`) plus a summary. Schema downgrades
are refused.

```bash
python -m app.backup.cli plan --root ~/nanoclaw --backup-dir ~/nanoclaw-backups <backup-id>
```

## Restore

The generated script runs on the nanoclaw host where the checkout is writable:

```bash
python -m app.backup.cli restore-script --backup-dir ~/nanoclaw-backups <backup-id> --output restore.sh
bash restore.sh plan       # authoritative dry-run on the host
bash restore.sh import     # partial backup into an existing install
bash restore.sh restore    # full-system backup only (includes data/v2.db)
```

`restore` stops the service, snapshots current state, replaces it, restarts and
health-checks. `import` applies a partial backup into a running install. The
script probes for a Node runtime that can load the checkout's `better-sqlite3`,
never restores `data/upgrade-state.json`, and refuses schema downgrades.

## Notes

- Backups contain configuration, conversation history and (encrypted) `.env`.
  Store them with appropriate permissions; never commit them.
- The OneCLI Agent Vault is separate: reconnect it after a fresh-host restore
  (`ONECLI_URL` / `ONECLI_API_KEY` in `.env`).
- `~/.config/nanoclaw` allowlists live outside the checkout; copy them manually
  if needed.
- The dashboard's Compose stack no longer mounts a writable backup volume.
