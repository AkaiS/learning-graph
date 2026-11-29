#!/usr/bin/env bash
# One-time: install playwright-core into .verify-runs/.tools (outside package.json).
# Journeys drive the installed Google Chrome (channel "chrome"), so no browser download.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"
tools="$repo/.verify-runs/.tools"
mkdir -p "$tools"
[ -f "$tools/package.json" ] || echo '{"private":true}' >"$tools/package.json"
npm install --prefix "$tools" --no-audit --no-fund --silent playwright-core@1.65.1
node -e "console.log('playwright-core', require('$tools/node_modules/playwright-core/package.json').version)"
test -d "/Applications/Google Chrome.app" || { echo "Google Chrome not installed at /Applications" >&2; exit 1; }
