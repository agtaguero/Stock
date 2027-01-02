#!/usr/bin/env bash
# Launch a private software-rendered Wayland display without X11 or XWayland.
set -euo pipefail
cd "$(dirname "$0")/../.."
unset DISPLAY XAUTHORITY WAYLAND_DISPLAY
case "${1:-weston}" in
  weston|mutter) renderer=${1:-weston} ;;
  *) echo 'Choose weston or mutter.' >&2; exit 2 ;;
esac
tests=(tests/e2e/continuity.spec.ts tests/e2e/research.spec.ts)
match='follow and time lock|七项独立选项|深色大字|跨 22 轮'
export XDG_SESSION_TYPE=wayland
root=$(mktemp -d)
export HOME="$root" XDG_RUNTIME_DIR="$root/run"
export XDG_CONFIG_HOME="$root/config" XDG_CACHE_HOME="$root/cache" XDG_DATA_HOME="$root/data"
mkdir -m700 "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$XDG_DATA_HOME"
socket=wayland-stock-test
if [[ $renderer == mutter ]]; then
  tests+=(tests/e2e/workspace.spec.ts)
  match+='|fresh library|four clock states|5,000 quotes'
  LIBGL_ALWAYS_SOFTWARE=1 GSETTINGS_BACKEND=memory mutter --wayland --headless --no-x11 \
    --virtual-monitor 1728x1080 --wayland-display="$socket" >"$root/session.log" 2>&1 &
else
  bash tests/platform/weston-session.sh headless --socket="$socket" \
    --width=1728 --height=1080 --idle-time=0 --no-config --log="$root/session.log" &
fi
compositor=$!
cleanup() {
  kill "$compositor" 2>/dev/null || true
  wait "$compositor" 2>/dev/null || true
  rm -rf -- "$root"
}
trap cleanup EXIT
export WAYLAND_DISPLAY="$socket"
for i in {1..120}; do
  [[ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]] && break
  kill -0 "$compositor" 2>/dev/null || break
  sleep 0.1
done
if [[ ! -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]]; then
  tail -20 "$root/session.log" >&2
  exit 1
fi
STOCK_CI_E2E="$renderer" node node_modules/@playwright/test/cli.js test "${tests[@]}" -g "$match"
