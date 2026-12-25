#!/usr/bin/env bash
set -uo pipefail
run_dir="${1:?usage: stop.sh RUN_DIR}"
state="$run_dir/state"
# npx starts the server through a shell on Linux, so the server can be several levels below the recorded PID.
tree() {
  local child
  for child in $(pgrep -P "$1"); do tree "$child"; done
  echo "$1"
}
# Listed before the first kill: a process whose parent has died is no longer found through it.
pids=()
for svc in api web; do
  pid="$(cat "$state/$svc.pid" 2>/dev/null)" || continue
  kill -0 "$pid" 2>/dev/null && pids+=($(tree "$pid"))
done
if [ ${#pids[@]} -gt 0 ]; then
  kill -TERM "${pids[@]}" 2>/dev/null
  sleep 2
  for pid in "${pids[@]}"; do kill -KILL "$pid" 2>/dev/null; done
fi
cp "$state"/*.log "$run_dir/evidence/" 2>/dev/null
rm -rf "$state"
echo "stopped; evidence kept in $run_dir/evidence:"
ls -1 "$run_dir/evidence"
