# Demo instance

A self-contained demo of the nanoclaw dashboard — **no nanoclaw host needed**.
The backend runs the **demo mock profile** (`NANOCLAW_MOCK_PROFILE=demo`): a
realistic multi-tier agent network an engineer would use, with coherent demo
message content. The UI is reachable **only** through a reverse proxy on the
external proxy Docker network; nothing is exposed on the host.

## What the demo shows

- **Routing flow**: human channels (WhatsApp, Matrix, Mobile, CLI) → primary
  agent `marvin` → connected specialist agents (`researcher`, `coder`,
  `reviewer`, `planner`, `ops`, `writer`), with a stale/unlinked example tray.
- **KPI header + attention banner**: active agents, context peak, tokens and
  estimated cost today, host metrics, plus a demo approval alert.
- **Live activity feed**: messages, replies, tool calls and errors — synthetic,
  generic and clearly labelled “Mock data”.
- **Operations view**: Overview, Usage, Configuration, Logs and Backup tabs,
  all working against mock endpoints.

## Prerequisites

- Docker + Docker Compose **v2.24 or newer** on the host (the override uses the
  `!override` YAML tag).
- An external Docker network for the reverse proxy (e.g. nginx-proxy / traefik /
  caddy). Its name is host-specific — set it as `NANOCLAW_PROXY_NETWORK` in the
  gitignored `.env` (see below). The reverse proxy routes a domain to the
  `frontend` container on port `80`.

## Deploy

1. **Clone the repo** into the demo folder on the host:

   ```sh
   git clone <repo-url> <demo-folder>
   cd <demo-folder>
   ```

2. **Create the gitignored `.env`** (host-specific values live here — never in
   the repo). At minimum:

   ```sh
   cp .env.example .env
   ```

   The demo override sets `NANOCLAW_MOCK_PROFILE=demo` and forces
   `NANOCLAW_ENABLED=false` itself. Keep `VITE_BACKEND_WS_URL` blank (the
   override forces it empty at build time). Add the host-specific values here:

   ```sh
   NANOCLAW_PROXY_NETWORK=<your-proxy-network-name>
   # Required when the demo is served on a public domain: the backend rejects
   # browser origins that are not loopback/LAN (WebSocket closes with 4003).
   NANOCLAW_ALLOWED_ORIGINS=https://<your-demo-domain>
   ```

   `NANOCLAW_ALLOWED_ORIGINS` accepts a comma-separated list. Leave it empty
   only for a LAN-only demo.

3. **Ensure the proxy network exists** (create it if your reverse proxy
   hasn't):

   ```sh
   docker network create <your-proxy-network-name>
   ```

4. **Start the stack**:

   ```sh
   docker compose -f docker-compose.yml -f docker-compose.demo.yml up --build -d
   ```

5. **Verify**:

   ```sh
   # Nothing published on the host — both services must show no host ports.
   docker compose -f docker-compose.yml -f docker-compose.demo.yml ps

   # The frontend is on the proxy network; the backend is internal-only.
   docker network inspect <your-proxy-network-name>   # frontend attached, backend absent
   ```

   Point the reverse proxy at `frontend:80` (e.g. `proxy_pass http://frontend;`
   in nginx, or the equivalent upstream in your proxy). The frontend nginx
   proxies `/ws/` and `/api/` to the backend internally, so the browser only
   ever talks to the frontend.

## Keeping the demo in sync

**Policy:** the public demo must always run the latest green `main`. The sync
script below is the supported way to guarantee that; if CI job names change,
update `REQUIRED_CHECKS` in `scripts/sync_demo.sh` so the gate keeps working.


`scripts/sync_demo.sh` updates a demo checkout to `origin/main` once the
required GitHub checks (`test-backend`, `build-frontend`, `test-frontend`,
`deps-python`, `deps-node`, `secrets`) are green on that commit. It:

1. fetches `origin/main` and exits when already current;
2. refuses to touch a checkout with modified tracked files;
3. fast-forwards to the target commit;
4. rebuilds and restarts `docker-compose.yml` + `docker-compose.demo.yml`;
5. verifies `/health` (mock source) and the frontend title through the frontend
   container, rolling back to the previous commit on failure.

Run it manually from the checkout:

```sh
./scripts/sync_demo.sh
```

To keep the demo updated automatically, schedule it on the demo host (example:
every 10 minutes via `crontab -e`):

```cron
*/10 * * * * /path/to/nanoclaw-dashboard-demo/scripts/sync_demo.sh >> /path/to/nanoclaw-dashboard-demo-sync.log 2>&1
```

Notes:
- The checkout must be on `main` with no local modifications. Host-specific
  values stay in the gitignored `.env`: `NANOCLAW_PROXY_NETWORK` for the proxy
  network and `NANOCLAW_ALLOWED_ORIGINS` for the public demo domain.
- If the target commit is still building or failed CI, the script logs
  “CI not green” and retries on the next run. Set `DEMO_SYNC_SKIP_CI=1` only for
  an emergency manual bypass.
- Optional `GITHUB_TOKEN` avoids the unauthenticated GitHub API rate limit
  (60 requests/hour); the script only queries the API when a new commit is
  detected.
- Logs go to stdout; failures leave the previously running stack in place.

## Privacy

- The repo contains **no personal or host-specific information**. VPS address,
  folder path, and reverse-proxy network name are host values — they belong in
  the gitignored `.env` on the host (or the operator's private notes), never in
  the repository.
- All demo agent names and message content are generic roles and fictional
  engineering tasks.
- **The demo is unauthenticated** (same posture as the production dashboard —
  see `SECURITY.md`). It carries only synthetic data, but it is reachable
  through a public reverse proxy: never point it at real data, secrets, or a
  nanoclaw host.

## Teardown

```sh
docker compose -f docker-compose.yml -f docker-compose.demo.yml down
```