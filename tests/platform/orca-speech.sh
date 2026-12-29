#!/usr/bin/env bash
# Run as a dedicated regular test user with no other screen reader.
set -euo pipefail
umask 077
if (( $# > 1 )) || [[ ${1:-} != "" && ${1:-} != "--research" ]]; then
  echo 'Usage: bash tests/platform/orca-speech.sh [--research]' >&2
  exit 2
fi
cd "$(dirname "$0")/../.."
if [[ $(id -u) = 0 ]]; then
  echo 'Use a regular test user.' >&2
  exit 2
fi
binary=${GUANCHAO_APP:-/opt/guanchao-stock-p1/guanchao-stock-p1}
[[ -x "$binary" && -x /usr/lib/speech-dispatcher-modules/sd_dummy ]] || {
  echo 'Missing installed application or silent Speech Dispatcher module.' >&2
  exit 2
}
/usr/bin/python3 -c 'import importlib.util; assert importlib.util.find_spec("pyatspi") is not None'
for bin in orca speech-dispatcher dbus-send dbus-run-session node xvfb-run Xvfb xauth xdotool openbox; do
  command -v "$bin" >/dev/null || { echo "Test dependency missing: $bin" >&2; exit 2; }
done
h=$(mktemp -d)
trap 'rm -rf -- "$h"' EXIT
mkdir "$h/run" "$h/tmp" "$h/.config" "$h/.config/speech-dispatcher"
touch "$h/.stock-virtual-display"
# Never use the caller's audio server. Only inspect Orca's text output.
printf 'pcm.!default { type null }\n' > "$h/.asoundrc"
cat > "$h/.config/speech-dispatcher/speechd.conf" <<'CONF'
AudioOutputMethod "alsa"
AddModule "dummy" "sd_dummy" ""
DefaultModule "dummy"
CONF
# Disable automatic page reading so the two sections start with explicit focus.
mkdir -p "$h/.local/share/orca"
cat > "$h/.local/share/orca/user-settings.conf" <<'PREFS'
{
  "general": {
    "sayAllOnLoad": false,
    "enableSpeech": true,
    "activeProfile": ["Default", "default"],
    "startingProfile": ["Default", "default"]
  },
  "profiles": {
    "default": {
      "profile": ["Default", "default"],
      "sayAllOnLoad": false,
      "pronunciations": {},
      "keybindings": {}
    }
  },
  "pronunciations": {},
  "keybindings": {}
}
PREFS
env -i TEST_CASE="${1:-}" HOME="$h" PATH="$PATH" LANG=C.UTF-8 TZ=Asia/Shanghai \
  TMPDIR="$h/tmp" XDG_RUNTIME_DIR="$h/run" GUANCHAO_APP="$binary" \
  GUANCHAO_TEST_CONTAINER="${GUANCHAO_TEST_CONTAINER:-0}" XDG_SESSION_TYPE=x11 GDK_BACKEND=x11 \
  xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' dbus-run-session -- bash -euc '
    openbox --sm-disable >"$HOME/wm.log" 2>&1 &
    server=$!
    PYTHONUNBUFFERED=1 orca --debug-file "$HOME/speech.log" -e speech -d braille >"$HOME/orca.log" 2>&1 &
    reader=$!
    function cleanup_session {
      kill "$reader" "$server" 2>/dev/null || true
      wait "$reader" "$server" 2>/dev/null || true
    }
    trap cleanup_session EXIT
    for i in {1..120}; do
      kill -0 "$reader" || { echo "Orca failed to start." >&2; exit 1; }
      if grep -q "SPEECH OUTPUT:" "$HOME/speech.log" 2>/dev/null; then break; fi
      sleep 0.1
    done
    grep -q "SPEECH OUTPUT:" "$HOME/speech.log"
    timeout 165 node tests/platform/desktop-input.mjs x11 orca "$TEST_CASE"
    kill -0 "$reader"
    cleanup_session
    trap - EXIT
    node tests/platform/read-orca.mjs "$TEST_CASE"
  '
