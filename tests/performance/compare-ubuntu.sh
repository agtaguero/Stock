#!/usr/bin/env bash
# Restrict native GUI checks to the two named debs in a fresh hosted runner.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
[[ ${GITHUB_REPOSITORY:-} == agtaguero/Stock && ${RUNNER_OS:-} == Linux ]]
[[ -n ${RUNNER_TEMP:-} && ${GITHUB_SHA:-} == "$(git rev-parse HEAD)" ]]
[[ ${GUANCHAO_TEST_CONTAINER:-0} == 0 && $(id -u) != 0 && $(dpkg --print-architecture) == amd64 ]]
[[ ${1:-} =~ ^[12]$ && -z ${DISPLAY:-} && -z ${WAYLAND_DISPLAY:-} ]]
source /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 ]]
pkg=guanchao-stock-p1
patch=5
if [[ ${2:-} == installed-values ]]; then patch=6; fi
file="$pkg-1.0.0-alpha.1.p1.9.$patch-linux-amd64.deb"
[[ ! -e /opt/$pkg && ! -e /usr/bin/$pkg ]]
if dpkg-query -W "$pkg" >/dev/null 2>&1; then exit 1; fi
umask 077
work=$(mktemp -d "$RUNNER_TEMP/compare.XXXXXXXX")
check_pinned() {
  local arm=$1 commit=$2 digest=$3 src="$RUNNER_TEMP/compare-$1"
  local deb="$src/$file"
  grep -Fq "$commit" "$src/README.txt"
  [[ -f $deb && ! -L $deb ]]
  echo "$digest  $deb" | sha256sum --check --strict -
  [[ $(dpkg-deb -f "$deb" Package) == "$pkg" && $(dpkg-deb -f "$deb" Architecture) == amd64 ]]
  [[ $(dpkg-deb -f "$deb" Version) == "1.0.0~alpha.1.p1.9.$patch" ]]
  dpkg-deb -x "$deb" "$work/$arm"
  printf 'Verified %s %s %s\n' "$arm" "$commit" "$digest"
}
case "${2:-compare-ubuntu}" in
  compare-ubuntu)
    check_pinned a 594cc3e9e82255b503e3866bc9d3d618fe4a0b61 88c552d526141e1ca43ef7e8a75da7a82f5516d3c6d70a3f956e75f3e8ecce0b
    check_pinned b 611f905ca7646387b233d56884ad2e298847f0f1 51a6355e4b6909ece2526e7e20b9d98ee89d1cc82cd01dcfe30adc41715f964c
    ;;
  installed-values)
    check_pinned a 9a3f74396fc1a3d6ba53ab30de3023dfb7574c15 3ce4e00416ed72c07c34723638d27253d5266a0da6c466f83ef60ab0d4de427a
    check_pinned b ddc7d55dfaa9734738c6b76534ced80e1053d15d f24c8d2f7cd048ffbe34da5b67ab2c124573b958119f971e5a5ff4038a6807b3
    ;;
  installed-columns)
    check_pinned a 611f905ca7646387b233d56884ad2e298847f0f1 51a6355e4b6909ece2526e7e20b9d98ee89d1cc82cd01dcfe30adc41715f964c
    check_pinned b b654da699b1035bbb83d8b7ccfa50fc8fd424f44 b3b77037440535d24cf6d207042539400a60fe93cffeea4917d867c410bcc566
    ;;
  *) exit 1 ;;
esac

sudo apt-get install -y --no-install-recommends "$RUNNER_TEMP/compare-a/$file" libxtst6
helper="/opt/$pkg/chrome-sandbox"
[[ $(stat -c '%u:%a' "$helper") == 0:4755 ]]
for arm in a b; do
  app="$work/$arm/opt/$pkg"
  [[ -x $app/$pkg && -f $app/chrome-sandbox && ! -L $app/chrome-sandbox ]]
  cmp "$helper" "$app/chrome-sandbox"
  mv "$app/chrome-sandbox" "$work/$arm-original"
  ln -s "$helper" "$app/chrome-sandbox"
  [[ $(stat -Lc '%u:%a' "$app/chrome-sandbox") == 0:4755 ]]
done
mkdir "$work/home"
out="$RUNNER_TEMP/compare-ubuntu.jsonl"
[[ ! -e $out ]]
HOME="$work/home" GUANCHAO_XVFB_COMPARISON=1 GUANCHAO_COMPARE_PATCH="$patch" xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
  node --no-warnings tests/performance/compare-ubuntu.mjs \
  "$work/a/opt/$pkg/$pkg" "$work/b/opt/$pkg/$pkg" "$1" > "$out"
.venv/bin/python -m tests.performance.compare_ubuntu "$1" "$out"
sha256sum "$out"
