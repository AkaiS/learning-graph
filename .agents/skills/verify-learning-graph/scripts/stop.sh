#!/usr/bin/env bash
# Stop the processes one verification run started and delete its disposable state.
# Keeps RUN_DIR/evidence. Usage: stop.sh RUN_DIR
set -uo pipefail
run_dir="${1:?usage: stop.sh RUN_DIR}"
state="$run_dir/state"
for svc in api web; do
  pid="$(cat "$state/$svc.pid" 2>/dev/null)" || continue
  # npx -> node: kill the child tree first, then the recorded process.
  pkill -TERM -P "$pid" 2>/dev/null
  kill -TERM "$pid" 2>/dev/null
done
sleep 2
for svc in api web; do
  pid="$(cat "$state/$svc.pid" 2>/dev/null)" || continue
  kill -0 "$pid" 2>/dev/null && { pkill -KILL -P "$pid"; kill -KILL "$pid"; }
done
cp "$state"/*.log "$run_dir/evidence/" 2>/dev/null
rm -rf "$state"
echo "stopped; evidence kept in $run_dir/evidence:"
ls -1 "$run_dir/evidence"
