#!/usr/bin/env bash
# Runs the journeys that call no model, each on its own instance, and fails if any of them fails.
set -uo pipefail
skill="$(cd "$(dirname "$0")/.." && pwd)"
runs="$(cd "$skill/../../.." && pwd)/.verify-runs"
stamp="$(date +%s)"
journeys=(reader-races web-source-save-races challenge-history nodepanel-ai-persistence domains)

failed=()
for journey in "${journeys[@]}"; do
  echo "== $journey"
  run_dir="$runs/ci-$stamp-$journey"
  # Only this journey serves its article from 127.0.0.1.
  allow_local=0; [ "$journey" = web-source-save-races ] && allow_local=1
  LG_ALLOW_LOCAL_FETCH=$allow_local "$skill/scripts/launch.sh" "ci-$stamp-$journey" &&
    node "$skill/journeys/$journey.mjs" "$run_dir" || failed+=("$journey")
  [ -d "$run_dir/state" ] && "$skill/scripts/stop.sh" "$run_dir" >/dev/null
done

[ ${#failed[@]} -eq 0 ] || { echo "failed: ${failed[*]}" >&2; exit 1; }
echo "all ${#journeys[@]} journeys passed"
