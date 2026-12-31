#!/usr/bin/env bash
# Installed Ubuntu 22.04 or 24.04 package, run as a regular user. All input, selection,
# accessibility settings, IME history, and session buses stay in private sessions.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ $(id -u) = 0 ]]; then
  echo 'Use a regular test user.' >&2
  exit 2
fi
binary=${GUANCHAO_APP:-/opt/guanchao-stock-p1/guanchao-stock-p1}
[[ -x "$binary" ]] || { echo 'Installed application missing.' >&2; exit 2; }
for bin in dbus-send dbus-run-session node Xvfb xvfb-run xauth xclip xdotool openbox ibus-daemon ibus weston Xwayland; do
  command -v "$bin" >/dev/null || { echo "Test dependency missing: $bin" >&2; exit 2; }
done
if ! command -v wayland-info >/dev/null && ! command -v weston-info >/dev/null; then
  echo 'Need wayland-info or the legacy weston-info from Weston 9.' >&2
  exit 2
fi
/usr/bin/python3 -c 'import importlib.util; assert importlib.util.find_spec("pyatspi") is not None'
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
for system in wayland x11; do
  h="$scratch/$system"
  mkdir -m 700 "$h" "$h/run" "$h/tmp"
  touch "$h/.stock-virtual-display"
  env -i HOME="$h" PATH="$PATH" LANG=C.UTF-8 TZ=Asia/Shanghai \
      TMPDIR="$h/tmp" XDG_RUNTIME_DIR="$h/run" GUANCHAO_APP="$binary" \
      GUANCHAO_TEST_CONTAINER="${GUANCHAO_TEST_CONTAINER:-0}" XDG_SESSION_TYPE="$system" \
      xvfb-run -a -s '-screen 0 1920x1200x24 -nolisten tcp' dbus-run-session -- bash -euc '
    driver=tests/platform/desktop-input.mjs
    function cleanup_session {
      kill "$server" 2>/dev/null || true
      wait "$server" 2>/dev/null || true
    }
    if [[ $XDG_SESSION_TYPE == wayland ]]; then
      export WAYLAND_DISPLAY=wayland-stock-input
      info=wayland-info
      command -v "$info" >/dev/null || info=weston-info
      bash tests/platform/weston-session.sh x11 --xwayland --socket="$WAYLAND_DISPLAY" \
        --idle-time=0 --no-config --width=1728 --height=1080 --log="$HOME/weston.log" &
      server=$!
      trap cleanup_session EXIT
      unset DISPLAY
      for i in {1..120}; do
        kill -0 "$server" || { tail -12 "$HOME/weston.log" >&2; exit 1; }
        "$info" >/dev/null 2>&1 && break
        sleep 0.1
      done
      "$info" >/dev/null
      GDK_BACKEND=wayland timeout 90 node "$driver" wayland
      xid=$(sed -nE "s/.*[Dd]isplay (:[[:digit:]]+).*/\\1/p" "$HOME/weston.log" | head -1)
      [[ "$xid" =~ ^:[0-9]+$ ]]
      unset WAYLAND_DISPLAY
      DISPLAY="$xid" GDK_BACKEND=x11 timeout 90 node "$driver" xwayland
    else
      export GDK_BACKEND=x11 XMODIFIERS=@im=ibus GTK_IM_MODULE=ibus QT_IM_MODULE=ibus
      openbox --sm-disable >"$HOME/openbox.log" 2>&1 &
      server=$!
      trap cleanup_session EXIT
      /usr/bin/python3 - << "PY"
from gi.repository import Gio
desktop = Gio.Settings.new("org.gnome.desktop.interface")
ibus = Gio.Settings.new("org.freedesktop.ibus.general")
desktop.set_boolean("toolkit-accessibility", True)
ibus.set_strv("preload-engines", ["libpinyin"])
Gio.Settings.sync()
PY
      ibus-daemon --daemonize --xim
      for i in {1..60}; do
        if [[ $(ibus engine 2>/dev/null || true) == libpinyin ]]; then break; fi
        ibus engine libpinyin >/dev/null 2>&1 || true
        sleep 0.2
      done
      [[ $(ibus engine) == libpinyin ]]
      timeout 100 node "$driver" x11
      ibus exit >/dev/null
    fi'
done
