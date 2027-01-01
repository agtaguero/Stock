#!/usr/bin/env bash
# Run the installed command unchanged on a disposable X11 display, outside Playwright.
set -euo pipefail
[[ "$(id -u)" != 0 && -x /usr/bin/guanchao-stock-p1 ]]
profile=$(mktemp -d)
trap 'rm -rf -- "$profile"' EXIT
unset WAYLAND_DISPLAY GUANCHAO_TEST_CONTAINER GUANCHAO_APP GUANCHAO_HOME
export XDG_CONFIG_HOME="$profile/config" XDG_CACHE_HOME="$profile/cache"
export XDG_DATA_HOME="$profile/data" XDG_RUNTIME_DIR="$profile/run" XDG_SESSION_TYPE=x11
mkdir -m700 "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$XDG_DATA_HOME" "$XDG_RUNTIME_DIR"
export HOME="$profile" LC_ALL=C.UTF-8
python3 -I tests/platform/early_desktop.py
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' dbus-run-session -- bash -s <<'SESSION'
set -euo pipefail
/usr/bin/guanchao-stock-p1 >"$HOME/launch.log" 2>&1 &
pid=$!
finish() {
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
}
trap finish EXIT
for i in {1..120}; do
  kill -0 "$pid" 2>/dev/null || break
  if [[ -s "$XDG_CONFIG_HOME/GuanchaoStock-P1/local/database/stock.sqlite3" ]]; then
    ids=$(xwininfo -root -tree | awk '/"guanchao-stock-p1" "guanchao-stock-p1"/ { print $1 }')
    for id in $ids; do
      # GTK also creates a 10x10 helper with the application's WM_CLASS.
      if xwininfo -id "$id" 2>/dev/null | awk '
        $1=="Width:" {w=$2} $1=="Height:" {h=$2} /Map State: IsViewable/ {visible=1}
        END {exit !(visible && w >= 400 && h >= 400)}
      '; then
        xprop -id "$id" WM_CLASS
        server_pid() {
          ps -ww --ppid "$pid" -o pid=,args= | awk '/\/stock-server .*--prepare-desktop/ { print $1 }'
        }
        first=$(server_pid)
        [[ $first =~ ^[0-9]+$ ]]
        timeout -k 3 20 /usr/bin/guanchao-stock-p1 >"$HOME/reopen.log" 2>&1
        kill -0 "$pid" "$first"
        [[ $(server_pid) == "$first" ]]
        echo 'A second desktop command kept the same owner and one prepared local backend.'
        echo 'Desktop opened from the installed command with a fresh local database.'
        exit 0
      fi
    done
  fi
  sleep .25
done
tail -15 "$HOME/launch.log" >&2
echo 'No visible Guanchao window with a fresh local database' >&2
exit 1
SESSION
