#!/usr/bin/env bash
# Start an isolated Learning Graph instance (API + Vite) on a fresh SQLite file.
# Usage: launch.sh [RUN_ID]   (default RUN_ID: verify-<epoch>)
# Env:   VERIFY_API_PORT (default 3101), VERIFY_WEB_PORT (default 5273)
# Prints the run directory on the last line. Exits non-zero if not ready in 60 s.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"
run_id="${1:-verify-$(date +%s)}"
api_port="${VERIFY_API_PORT:-3101}"
web_port="${VERIFY_WEB_PORT:-5273}"
run_dir="$repo/.verify-runs/$run_id"
state="$run_dir/state"
evidence="$run_dir/evidence"

for p in "$api_port" "$web_port"; do
  if lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "port $p is already in use; pick other VERIFY_*_PORT values" >&2; exit 1
  fi
done
mkdir -p "$state" "$evidence"

cd "$repo"
export LG_DB_PATH="$state/learning-graph.db" API_PORT="$api_port" LOGFIRE_ENVIRONMENT=verify
nohup npx tsx --experimental-loader=@opentelemetry/instrumentation/hook.mjs \
  --import ./server/instrumentation.ts server/index.ts >"$state/api.log" 2>&1 &
echo $! >"$state/api.pid"
nohup npx vite --port "$web_port" --strictPort >"$state/web.log" 2>&1 &
echo $! >"$state/web.pid"
cat >"$state/instance.env" <<ENV
RUN_ID=$run_id
RUN_DIR=$run_dir
LG_DB_PATH=$LG_DB_PATH
API_PORT=$api_port
WEB_PORT=$web_port
WEB_URL=http://localhost:$web_port
API_URL=http://localhost:$api_port/api
ENV

for _ in $(seq 1 60); do
  if curl -sf "http://localhost:$api_port/api/graph" >/dev/null &&
     curl -sf "http://localhost:$web_port/api/graph" >/dev/null &&
     curl -sf "http://localhost:$web_port/" | grep -q '<div id="root">'; then
    echo "ready: web http://localhost:$web_port  api http://localhost:$api_port/api"
    echo "$run_dir"; exit 0
  fi
  sleep 1
done
echo "not ready after 60 s; see $state/api.log and $state/web.log" >&2; exit 1
