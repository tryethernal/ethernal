#!/usr/bin/env bash
# Runs repro.mjs against the posthog-js versions pinned in yarn.lock (app) and landing/package-lock.json (landing).
# Exits non-zero unless every check passes for the "fixed" run (the guard in src/stores/user.js).
# Needs node + a playwright install with Chromium (set PW_MODULE to its index.mjs if not resolvable).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
APP_V="${APP_V:-1.215.5}"; LANDING_V="${LANDING_V:-1.357.2}"
for v in "$APP_V" "$LANDING_V"; do (mkdir -p "$TMP/$v" && cd "$TMP/$v" && npm pack "posthog-js@$v" -q >/dev/null && tar xzf posthog-js-*.tgz); done
PH_APP_JS="$TMP/$APP_V/package/dist/array.full.js" PH_LANDING_JS="$TMP/$LANDING_V/package/dist/array.full.js" node "$HERE/repro.mjs"
