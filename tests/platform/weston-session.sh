#!/usr/bin/env bash
# The Ubuntu 22.04 and 24.04 versions of Weston use different backend and renderer flags.
set -euo pipefail
backend=${1:-}
case "$backend" in
  headless|x11) shift ;;
  *) echo 'Expected a headless or X11 Weston backend.' >&2; exit 2 ;;
esac
case "$(weston --version)" in
  'weston 9.'*|'weston 10.'*) exec weston --backend="$backend-backend.so" --use-pixman "$@" ;;
  *) exec weston --backend="$backend" --renderer=pixman "$@" ;;
esac
