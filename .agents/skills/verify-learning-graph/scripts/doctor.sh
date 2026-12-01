#!/usr/bin/env bash
# Read-only health check of one verification instance.
# Usage: doctor.sh RUN_DIR
set -uo pipefail
run_dir="${1:?usage: doctor.sh RUN_DIR}"
# shellcheck disable=SC1091
source "$run_dir/state/instance.env"
fail=0
check() { if eval "$2" >/dev/null 2>&1; then echo "ok   $1"; else echo "FAIL $1"; fail=1; fi; }
echo "run $RUN_ID  rev $(git -C "$run_dir/../.." rev-parse --short HEAD)  db $LG_DB_PATH"
for svc in api web; do
  pid="$(cat "$run_dir/state/$svc.pid")"
  check "$svc process $pid alive" "kill -0 $pid"
done
# The listener on a port must descend from the process this run recorded.
owned() {
  local pid; pid="$(lsof -nP -t -iTCP:"$1" -sTCP:LISTEN | head -1)"
  while [ -n "$pid" ] && [ "$pid" -gt 1 ]; do
    [ "$pid" = "$2" ] && return 0
    pid="$(ps -o ppid= -p "$pid" | tr -d ' ')"
  done
  return 1
}
check "api :$API_PORT owned by this run" "owned $API_PORT $(cat "$run_dir/state/api.pid")"
check "web :$WEB_PORT owned by this run" "owned $WEB_PORT $(cat "$run_dir/state/web.pid")"
check "db file is this run's" "grep -q 'API listening on http://localhost:$API_PORT' '$run_dir/state/api.log' && test -f '$LG_DB_PATH'"
check "GET $API_URL/graph" "curl -sf $API_URL/graph"
check "web :$WEB_PORT serves the app" "curl -sf $WEB_URL/ | grep -q 'id=\"root\"'"
check "web proxy reaches this run's API" \
  "a=\$(curl -sf $API_URL/graph) && w=\$(curl -sf $WEB_URL/api/graph) && test -n \"\$a\" && test \"\$w\" = \"\$a\""
echo "graph: $(curl -s "$API_URL/graph" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const g=JSON.parse(s);console.log(g.nodes.length+" nodes, "+g.edges.length+" edges, "+g.domains.length+" domains")})')"
exit $fail
