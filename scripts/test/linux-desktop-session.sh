#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p .desktop-test
export OFMP_LINUX_TEST_OUTPUT="${OFMP_LINUX_TEST_OUTPUT:-$(mktemp -d "$PWD/.desktop-test/linux-system-XXXXXX")}"
if [[ ${1:-} == --package ]]; then
  package_root="${OFMP_LINUX_PACKAGE_ROOT:-$PWD/release/native/OFMP-linux-x64}"
  export OFMP_LINUX_APP_ROOT="$package_root/resources/app"
fi
# An isolated X server keeps test dialogs and clipboard out of the user's
# desktop. A window manager is required to verify real window state events.
if [[ ${OFMP_TEST_X11_READY:-0} != 1 ]]; then
  exec xvfb-run -a -s '-screen 0 1600x1000x24' env OFMP_TEST_X11_READY=1 dbus-run-session -- bash "$0" "$@"
fi
openbox >/tmp/ofmp-test-openbox-$$.log 2>&1 &
wm_pid=$!
trap 'kill "$wm_pid" 2>/dev/null || true' EXIT
export GTK_USE_PORTAL=0
sleep 0.3
electron=node_modules/electron/cli.js
node "$electron" scripts/desktop/desktop-linux-system-current.cjs
node "$electron" scripts/desktop/desktop-linux-system-current.cjs --restore
if [[ ${1:-} == --package ]]; then
  export OFMP_RADIUS_APP_ROOT="$OFMP_LINUX_APP_ROOT"
  node "$electron" scripts/desktop/desktop-radius-step-current.cjs
  node "$electron" scripts/desktop/desktop-engineering-defaults-current.cjs
  OFMP_FACILITIES_PACKAGED=1 OFMP_FACILITIES_PACKAGE_ROOT="$OFMP_LINUX_APP_ROOT" OFMP_CURRENT_CASE='compiled C++' \
    node "$electron" scripts/desktop/desktop-ui-perf-current.cjs
  node scripts/test/linux-packaged-smoke.mjs "$package_root/OFMP"
fi
echo "Linux test evidence: $OFMP_LINUX_TEST_OUTPUT"
