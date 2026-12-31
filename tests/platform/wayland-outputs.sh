#!/usr/bin/env bash
# Launch a private X server only as a backend for two Sway outputs and an input device.
# Electron itself must use native Wayland. No display from the caller is used.
set -euo pipefail
export GUANCHAO_APP="${GUANCHAO_APP:-/opt/guanchao-stock-p1/guanchao-stock-p1}"
[[ "$(id -u)" != 0 && "$GUANCHAO_APP" = /* && -x "$GUANCHAO_APP" ]] || {
  echo 'Use an ordinary user and an absolute installed GUANCHAO_APP path.' >&2
  exit 1
}
for tool in dbus-run-session node sway swaymsg Xvfb xvfb-run xauth; do
  command -v "$tool" >/dev/null || { echo "Missing test dependency: $tool" >&2; exit 1; }
done
base=$(cd "$(dirname "$0")"; pwd)
unset SWAYSOCK I3SOCK DISPLAY WAYLAND_DISPLAY XAUTHORITY DBUS_SESSION_BUS_ADDRESS
# Sway 1.7 can acknowledge "disable" without removing an X11 output.
# With an outer window manager, close the private virtual output instead.
if [[ -n "${GUANCHAO_TEST_CLOSE_OUTPUT:-}" ]]; then
  [[ -n "${GUANCHAO_TEST_RECALL:-}" ]] || exit 1
  case "$GUANCHAO_TEST_CLOSE_OUTPUT" in
    跟随主窗|锁定证券|锁定时间) ;;
    *) echo 'Choose one window mode per disposable display.' >&2; exit 1 ;;
  esac
  for tool in openbox xprop xwininfo xdotool; do command -v "$tool" >/dev/null; done
fi
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
export HOME="$root" XDG_RUNTIME_DIR="$root/runtime" XDG_SESSION_TYPE=wayland
export XDG_CONFIG_HOME="$root/config" XDG_CACHE_HOME="$root/cache" XDG_DATA_HOME="$root/data"
export WLR_BACKENDS=x11 WLR_X11_OUTPUTS=2 WLR_RENDERER=pixman
mkdir -m 700 "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$XDG_DATA_HOME"
cd "$root"
touch .stock-virtual-display
target='1800x1200 pos 0 0 scale 1'
canvas=5200x2300x24
if [[ -n "${GUANCHAO_TEST_RECALL:-}" ]]; then
  [[ "${GUANCHAO_TEST_INSPECTOR_SCALE:-}" != 1 ]] || exit 1
  [[ $GUANCHAO_TEST_RECALL =~ ^(100|125|200)-(100|125|200)$ ]] || exit 1
  case "${GUANCHAO_TEST_RECALL#*-}" in
    125) target='2250x1500 pos 0 0 scale 1.25'; canvas=5600x2300x24 ;;
    200) target='3600x2400 pos 0 0 scale 2'; canvas=7000x2520x24 ;;
  esac
fi
cat > sway.conf <<CONF
xwayland disable
output X11-1 mode $target
output X11-2 mode 3200x2100 pos 1800 0 scale 2
workspace 1 output X11-1
workspace 2 output X11-2
default_border none
focus_follows_mouse no
for_window [shell="xdg_shell"] floating enable
CONF
xvfb-run -a -s "-screen 0 $canvas -nolisten tcp" dbus-run-session -- bash -s -- "$base" <<'SESSION'
set -euo pipefail
wm=
if [[ -n "${GUANCHAO_TEST_CLOSE_OUTPUT:-}" ]]; then
  openbox --sm-disable >wm.log 2>&1 &
  wm=$!
  for i in {1..100}; do
    xprop -root _NET_SUPPORTING_WM_CHECK | grep -q 'window id' && break
    sleep .05
  done
fi
sway --config "$HOME/sway.conf" >sway.log 2>&1 &
pid=$!
cleanup() {
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  if [[ -n "${wm:-}" ]]; then
    kill "$wm" 2>/dev/null || true
    wait "$wm" 2>/dev/null || true
  fi
}
trap cleanup EXIT
export SWAYSOCK="$XDG_RUNTIME_DIR/sway-ipc.$(id -u).$pid.sock"
for i in {1..100}; do
  [[ -S "$SWAYSOCK" ]] && break
  kill -0 "$pid" 2>/dev/null || break
  sleep .1
done
if [[ ! -S "$SWAYSOCK" ]]; then
  tail -12 sway.log >&2
  exit 1
fi
for sock in "$XDG_RUNTIME_DIR"/wayland-*; do
  if [[ -S "$sock" ]]; then export WAYLAND_DISPLAY="${sock##*/}"; break; fi
done
test -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY"
swaymsg -s "$SWAYSOCK" -q 'focus output X11-1'
if [[ -n "${GUANCHAO_TEST_CLOSE_OUTPUT:-}" ]]; then
  mapfile -t ids < <(xwininfo -root -tree | awk '/"wlroots - X11-2"/ {print $1}')
  [[ "${#ids[@]}" == 1 ]]
  xprop -id "${ids[0]}" WM_PROTOCOLS | grep -q WM_DELETE_WINDOW
  export STOCK_XVFB_DISPLAY="$DISPLAY" STOCK_XVFB_AUTH="$XAUTHORITY" STOCK_XVFB_SECOND="${ids[0]}"
fi
unset DISPLAY XAUTHORITY
node "$1/wayland-outputs.mjs"
SESSION
