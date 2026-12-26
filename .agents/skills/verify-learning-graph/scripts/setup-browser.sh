#!/usr/bin/env bash
set -euo pipefail
repo="$(cd "$(dirname "$0")/../../../.." && pwd)"
tools="$repo/.verify-runs/.tools"
mkdir -p "$tools"
[ -f "$tools/package.json" ] || echo '{"private":true}' >"$tools/package.json"
npm install --prefix "$tools" --no-audit --no-fund --silent playwright-core@1.65.1
node -e "console.log('playwright-core', require('$tools/node_modules/playwright-core/package.json').version)"
case "$(uname)" in
  Darwin) chrome="/Applications/Google Chrome.app" ;;
  *) chrome=/opt/google/chrome/chrome ;;
esac
test -e "$chrome" || { echo "Google Chrome not installed at $chrome" >&2; exit 1; }
