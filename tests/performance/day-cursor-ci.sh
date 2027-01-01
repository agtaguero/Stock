#!/usr/bin/env bash
# An isolated GitHub runner only. Use the same installed Chromium helper as the released desktop.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
[[ ${GITHUB_REPOSITORY:-} == agtaguero/Stock && ${RUNNER_OS:-} == Linux ]]
[[ -n ${RUNNER_TEMP:-} && ${GITHUB_SHA:-} == "$(git rev-parse HEAD)" ]]
[[ ${GUANCHAO_TEST_CONTAINER:-0} == 0 && $(id -u) != 0 && $(dpkg --print-architecture) == amd64 ]]
source /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 ]]
pkg=guanchao-stock-p1
[[ ! -e /opt/$pkg && ! -e /usr/bin/$pkg ]]
if dpkg-query -W "$pkg" >/dev/null 2>&1; then exit 1; fi
work=$(mktemp -d "$RUNNER_TEMP/cursor-sandbox.XXXXXXXX")
version=1.0.0-alpha.1.p1.9.4
deb="$work/$pkg.deb"
curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
  --connect-timeout 12 --max-time 180 --retry 2 \
  "https://github.com/agtaguero/Stock/releases/download/v$version/$pkg-$version-linux-amd64.deb" -o "$deb"
echo "0b6e1f8a3efee87a076ed57a6833b8ee862b531627b5157729c73be59df2595f  $deb" | sha256sum --check --strict
[[ $(dpkg-deb -f "$deb" Package) == "$pkg" && $(dpkg-deb -f "$deb" Architecture) == amd64 ]]
[[ $(dpkg-deb -f "$deb" Version) == "1.0.0~alpha.1.p1.9.4" ]]
sudo apt-get install -y --no-install-recommends "$deb"
helper="/opt/$pkg/chrome-sandbox"
electron=$(node -p "require('electron')")
bundled="$(dirname "$electron")/chrome-sandbox"
[[ -f $helper && ! -L $helper && -f $bundled && ! -L $bundled && -x $electron ]]
cmp "$helper" "$bundled"
[[ $(stat -c '%u:%a' "$helper") == 0:4755 ]]
mv "$bundled" "$work/npm-original"
ln -s "$helper" "$bundled"
[[ $(stat -Lc '%u:%a' "$bundled") == 0:4755 ]]
xvfb-run -a "$electron" --version
