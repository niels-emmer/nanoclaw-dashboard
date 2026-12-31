#!/usr/bin/env bash
# Sync a nanoclaw-dashboard demo checkout with main, but only after CI is green.
#
# Intended to run from the demo checkout on its host (cron/systemd timer), or
# manually:
#   /path/to/nanoclaw-dashboard-demo/scripts/sync_demo.sh
#
# What it does:
#   1. fetches origin/main and exits if the checkout is already current;
#   2. checks GitHub Actions check-runs for the target commit (skip with
#      DEMO_SYNC_SKIP_CI=1) and exits without deploying if CI is not green yet;
#   3. fast-forwards the checkout to origin/main (refuses on a dirty tree);
#   4. rebuilds and restarts the demo compose stack;
#   5. verifies the backend health (mock source) through the frontend container,
#      rolling back to the previous commit on failure.
#
# Optional env:
#   DEMO_REPO_DIR        checkout path (default: parent dir of this script)
#   DEMO_BRANCH          branch to follow (default: main)
#   DEMO_REMOTE          git remote (default: origin)
#   DEMO_SYNC_SKIP_CI=1  bypass the GitHub check-run gate
#   GITHUB_TOKEN         optional token for GitHub API rate limits (public repo)
set -euo pipefail

REPO_DIR="${DEMO_REPO_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
BRANCH="${DEMO_BRANCH:-main}"
REMOTE="${DEMO_REMOTE:-origin}"
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.demo.yml)
REQUIRED_CHECKS=(test-backend build-frontend test-frontend deps-python deps-node secrets)

log() { printf '[%s] %s\n' "$(date -Is)" "$*"; }

cd "$REPO_DIR"

exec 9>/tmp/nanoclaw-dashboard-demo-sync.lock
if ! flock -n 9; then
  log "another sync is already running; exiting"
  exit 0
fi

git fetch --quiet "$REMOTE" "$BRANCH"
local_rev=$(git rev-parse HEAD)
target_rev=$(git rev-parse "$REMOTE/$BRANCH")

if [ "$local_rev" = "$target_rev" ]; then
  log "already up to date at $(git rev-parse --short HEAD)"
  exit 0
fi

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  log "refusing to update: tracked files are modified in $REPO_DIR"
  exit 1
fi

current_branch=$(git rev-parse --abbrev-ref HEAD)
if [ "$current_branch" != "$BRANCH" ]; then
  log "switching from $current_branch to $BRANCH"
  git switch "$BRANCH"
fi

if [ "${DEMO_SYNC_SKIP_CI:-0}" != "1" ]; then
  remote_url=$(git remote get-url "$REMOTE")
  slug=$(printf '%s' "$remote_url" | sed -E 's#^git@github\.com:##; s#^https?://github\.com/##; s#\.git$##')
  api_url="https://api.github.com/repos/${slug}/commits/${target_rev}/check-runs?per_page=100"
  ci_json=$(mktemp)
  trap 'rm -f "$ci_json"' EXIT
  curl_args=(-fsSL -H "Accept: application/vnd.github+json")
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    curl_args+=(-H "Authorization: Bearer ${GITHUB_TOKEN}")
  fi
  if ! curl "${curl_args[@]}" "$api_url" -o "$ci_json"; then
    log "could not query GitHub check-runs for ${target_rev:0:7}; will retry next run"
    exit 1
  fi
  if ! python3 - "$ci_json" "${REQUIRED_CHECKS[@]}" <<'PY'
import json
import sys

data = json.load(open(sys.argv[1], encoding="utf-8"))
required = sys.argv[2:]
runs = data.get("check_runs", [])
latest = {}
for run in sorted(runs, key=lambda r: r.get("id", 0)):
    latest[run.get("name")] = run
problems = []
for name in required:
    run = latest.get(name)
    if run is None:
        problems.append(f"{name}: missing")
    elif run.get("status") != "completed":
        problems.append(f"{name}: {run.get('status')}")
    elif run.get("conclusion") != "success":
        problems.append(f"{name}: {run.get('conclusion')}")
if problems:
    print("CI not green: " + ", ".join(problems), file=sys.stderr)
    raise SystemExit(1)
PY
  then
    log "CI is not green for ${target_rev:0:7} yet; will retry next run"
    exit 0
  fi
fi

log "updating $(git rev-parse --short HEAD) -> $(git rev-parse --short "$target_rev")"
if ! git merge --ff-only "$target_rev"; then
  log "cannot fast-forward $BRANCH to $target_rev; manual intervention needed"
  exit 1
fi

rollback() {
  log "rolling back to $local_rev"
  git reset --hard "$local_rev"
  "${COMPOSE[@]}" up --build -d || true
}

verify() {
  local fe_id health page
  fe_id=$("${COMPOSE[@]}" ps -q frontend | head -1)
  if [ -z "$fe_id" ]; then
    return 1
  fi
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    health=$(docker exec "$fe_id" wget -q -T 3 -O - http://backend:8000/health 2>/dev/null || true)
    page=$(docker exec "$fe_id" wget -q -T 3 -O - http://127.0.0.1/ 2>/dev/null || true)
    if printf '%s' "$health" | grep -q '"status":"ok"' \
      && printf '%s' "$health" | grep -q '"source":"mock"' \
      && printf '%s' "$page" | grep -q '<title>NanoClaw Dashboard</title>'; then
      return 0
    fi
    sleep 2
  done
  return 1
}

if ! "${COMPOSE[@]}" up --build -d; then
  log "compose build/up failed"
  rollback
  exit 1
fi

if ! verify; then
  log "health verification failed after update"
  rollback
  exit 1
fi

log "synced to $(git rev-parse --short HEAD) and verified"
