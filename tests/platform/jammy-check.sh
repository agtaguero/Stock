#!/usr/bin/env bash
# The hosted 22.04 runner and the 22.04 guest run identical installed-app checks.
set -euo pipefail
cd "$(dirname "$0")/../.."
stage=${1:?Specify the check to run}
if [[ ${STOCK_JAMMY_VM:-false} == true ]]; then
  [[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
  exec sudo lxc exec stock-jammy --cwd /home/ubuntu/stock -- sudo -n -H -u ubuntu \
    env CI=true GITHUB_SHA="$GITHUB_SHA" LANG=C.UTF-8 bash tests/platform/jammy-check.sh "$stage"
fi
[[ $(id -u) != 0 && ${GUANCHAO_TEST_CONTAINER:-0} == 0 ]]
source /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 22.04 && $(dpkg --print-architecture) == amd64 ]]
export GUANCHAO_APP=/opt/guanchao-stock-p1/guanchao-stock-p1
export POLARS_MAX_THREADS=2 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
case "$stage" in
  prepare)
    [[ $GITHUB_SHA =~ ^[0-9a-f]{40}$ ]]
    (cd release && sha256sum --check --strict SHA256SUMS)
    grep -Fq "$GITHUB_SHA" release/README.txt
    node --version
    bash infrastructure/development/ubuntu-dependencies.sh jammy ;;
  upgrade) bash tests/platform/installed-upgrade.sh ;;
  install)
    sudo apt-get install -y --no-install-recommends ./release/guanchao-stock-p1-*.deb
    bash tests/platform/ubuntu-package.sh release 22.04
    bash tests/platform/ubuntu-launch.sh ;;
  quote|history|both)
    mode=$stage
    if [[ $stage == quote ]]; then mode=basis; fi
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/quote-live.mjs SZ "$mode" ;;
  directory)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/directory-live.mjs SZ ;;
  group)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/group-live.mjs ;;
  factors)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/shift-live.mjs jammy factors ;;
  shift)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/shift-live.mjs jammy ;;
  table)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/table-live.mjs SZ ;;
  snapshot)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/snapshot-live.mjs SZ ;;
  minutes)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/minute-live.mjs SZ ;;
  reference)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/reference-live.mjs SZ ;;
  first)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/first-live.mjs SZ ;;
  home)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/watch-live.mjs ;;
  long)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/long-live.mjs SZ ;;
  paired-basis)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/long-live.mjs SZ compare ;;
  index)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/history-index-live.mjs SZ ;;
  close)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/closing-live.mjs SZ ;;
  breadth)
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/breadth-live.mjs ;;
  desktop)
    STOCK_CI_E2E=x11 xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node node_modules/@playwright/test/cli.js test --max-failures=1
    xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/platform/local-examples.mjs
    dbus-run-session -- bash tests/platform/wayland.sh ;;
  mutter) dbus-run-session -- bash tests/platform/wayland.sh mutter ;;
  input) bash tests/platform/desktop-input.sh ;;
  record)
    systemd-detect-virt --vm --quiet
    printf '%s %s %s %s\n%s\n' "$ID" "$VERSION_ID" "$(dpkg --print-architecture)" \
      "$(getconf GNU_LIBC_VERSION)" "$GITHUB_SHA"
    cd release
    sha256sum guanchao-stock-p1-*.deb stock-server-*.tar.gz ;;
  remove) sudo apt-get remove -y guanchao-stock-p1 ;;
  *) echo "Unknown test: $stage" >&2; exit 2 ;;
esac
