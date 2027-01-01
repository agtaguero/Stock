#!/usr/bin/env bash
# Explicit comparison on fresh GitHub runners. Only the pinned A package installs.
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
mode=standard
case ${1:-} in
  p18-p19) a=8; b=9 ;;
  observe|frame) a=8; b=9; mode=$1 ;;
  p19-p191) a=9; b=9.1 ;;
  p191-p192) a=9.1; b=9.2 ;;
  early-1|early-2) a=9.3; b=early; mode=frame ;;
  *) exit 2 ;;
esac
umask 077
work=$(mktemp -d "$RUNNER_TEMP/paired.XXXXXXXX")
fetch_pinned() {
  local which=$1 suffix=$2 digest
  case $suffix in
    8) digest=bf259182664fd42248e019cd7bfc395b0e2a27adf4198beeb21c104d80225ccf ;;
    9) digest=5d3249693e0cdd7326576beadbfa88d783266b86761899196798f075b8a68ccb ;;
    9.1) digest=e5b62378df116873a81270aacb81668a0dd78a3c0e0bb550144e19edfb22aa07 ;;
    9.2) digest=d734d98e8bcaa06483d51f9d500ca8c7eb356b2568e414806720225275857673 ;;
    9.3) digest=aff852c3e62e785ea65e5d2a182584b695841f1622618255ad0ed6e77f72d56f ;;
    early)
      [[ $which == b ]]
      digest=a7a835d63ff8a8ed3545e4ec5e3a047956bc7dcdfa00720f6dd23190468708ef
      suffix=9.3 ;;
    *) exit 2 ;;
  esac
  local release="1.0.0-alpha.1.p1.$suffix" output="$work/$which.deb"
  if [[ $2 == 9.3 ]]; then
    grep -Fq '87717e0c25632ea16f29880524d2861f2c139fd8' "$RUNNER_TEMP/desktop-before/README.txt"
    cp "$RUNNER_TEMP/desktop-before/$pkg-$release-linux-amd64.deb" "$output"
  elif [[ $2 == early ]]; then
    grep -Fq '53118bbb7b51865685c4a93ab7dbe39e2ab96a2b' "$RUNNER_TEMP/desktop-early/README.txt"
    cp "$RUNNER_TEMP/desktop-early/$pkg-$release-linux-amd64.deb" "$output"
  else
    curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
      --max-filesize 200000000 --connect-timeout 15 --max-time 180 --retry 3 \
      "https://github.com/agtaguero/Stock/releases/download/v$release/$pkg-$release-linux-amd64.deb" -o "$output"
  fi
  echo "$digest  $output" | sha256sum --check --strict -
  [[ $(dpkg-deb -f "$output" Package) == "$pkg" && $(dpkg-deb -f "$output" Architecture) == amd64 ]]
  [[ $(dpkg-deb -f "$output" Version) == "1.0.0~alpha.1.p1.$suffix" ]]
  printf 'Verified %s %s %s\n' "$which" "$release" "$digest"
  dpkg-deb -x "$output" "$work/$which"
}
fetch_pinned a "$a"
fetch_pinned b "$b"
# Use the system-installed sandbox helper in both unpacked trees, byte-identical or fail.
sudo apt-get install -y --no-install-recommends "$work/a.deb"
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
out="$RUNNER_TEMP/$1.jsonl"
[[ ! -e $out ]]
HOME="$work/home" xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' \
  node --no-warnings tests/performance/paired-launch.mjs \
  "$work/a/opt/$pkg/$pkg" "$work/b/opt/$pkg/$pkg" 100 "$mode" > "$out"
if [[ $mode == standard ]]; then
  .venv/bin/python -m tests.performance.paired_launch "$out"
else
  .venv/bin/python -m tests.performance.visible_launch "$out" "$mode"
fi
sha256sum "$out"
