#!/usr/bin/env bash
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
# requestGuard rejects writes without a same-origin browser Origin; journeys call the API with this bearer token.
# LG_ALLOW_LOCAL_FETCH=1 (inherited) lets the API fetch a fixture page on 127.0.0.1; the web-sources journeys need it.
export LG_DB_PATH="$state/learning-graph.db" API_PORT="$api_port" LOGFIRE_ENVIRONMENT=verify LG_CAPTURE_TOKEN=verify
nohup npx tsx --experimental-loader=@opentelemetry/instrumentation/hook.mjs \
  --import ./server/instrumentation.ts server/index.ts >"$state/api.log" 2>&1 &
echo $! >"$state/api.pid"
nohup npx vite --port "$web_port" --strictPort >"$state/web.log" 2>&1 &
echo $! >"$state/web.pid"
cat >"$state/instance.env" <<ENV
RUN_ID=$run_id
RUN_DIR=$run_dir
LG_DB_PATH=$LG_DB_PATH
LG_CAPTURE_TOKEN=$LG_CAPTURE_TOKEN
LG_ALLOW_LOCAL_FETCH=${LG_ALLOW_LOCAL_FETCH:-0}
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
