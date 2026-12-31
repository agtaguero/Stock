#!/usr/bin/env bash
# Ubuntu 22.04 / Weston 9 and Ubuntu 24.04 / Weston 13. Use a separate, non-networked display for this test.
set -euo pipefail
cd "$(dirname "$0")/../.."
unset DISPLAY
export XDG_SESSION_TYPE=wayland WAYLAND_DISPLAY=wayland-stock-test
XDG_RUNTIME_DIR=$(mktemp -d)
export XDG_RUNTIME_DIR
options=(--backend=headless --renderer=pixman)
case "$(weston --version)" in
  'weston 9.'*|'weston 10.'*) options=(--backend=headless-backend.so --use-pixman) ;;
esac
weston "${options[@]}" --socket="$WAYLAND_DISPLAY" \
  --width=1728 --height=1080 --idle-time=0 --no-config --log="$XDG_RUNTIME_DIR/weston.log" &
compositor=$!
cleanup() {
  kill "$compositor" 2>/dev/null || true
  wait "$compositor" 2>/dev/null || true
  rm -rf -- "$XDG_RUNTIME_DIR"
}
trap cleanup EXIT
for i in {1..100}; do
  [[ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]] && break
  kill -0 "$compositor" 2>/dev/null || break
  sleep 0.1
done
if [[ ! -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]]; then
  cat "$XDG_RUNTIME_DIR/weston.log" >&2
  exit 1
fi
node node_modules/@playwright/test/cli.js test tests/e2e/continuity.spec.ts tests/e2e/research.spec.ts \
  -g 'follow and time lock|七项独立选项|深色大字|跨 22 轮'
