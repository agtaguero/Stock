#!/usr/bin/env bash
# Disposable, explicitly selected GitHub Actions checks only. Never use a real profile.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ ${CI:-} == true && ${GITHUB_SHA:-} =~ ^[0-9a-f]{40}$ && $(id -u) != 0 ]]
[[ ${GUANCHAO_TEST_CONTAINER:-0} == 0 && $(dpkg --print-architecture) == amd64 ]]
source /etc/os-release
if [[ $ID == ubuntu && $VERSION_ID == 22.04 && ${GITHUB_ACTIONS:-} != true ]]; then
  systemd-detect-virt --vm --quiet
  [[ $PWD == /home/ubuntu/stock ]]
else
  [[ $ID == ubuntu && ( $VERSION_ID == 24.04 || $VERSION_ID == 22.04 ) ]]
  [[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
fi
# Only start on an empty image. All paths to packages and app binaries are fixed.
[[ ! -e /opt/guanchao-stock-p1 && ! -e /usr/bin/guanchao-stock-p1 ]]
if dpkg-query -W guanchao-stock-p1 >/dev/null 2>&1; then exit 1; fi
current=1.0.0-alpha.1.p1.9.11
previous=1.0.0-alpha.1.p1.9.10
[[ $(node -p 'require("./package.json").version') == "$current" ]]
pkg="guanchao-stock-p1-$current-linux-amd64.deb"
old="guanchao-stock-p1-$previous-linux-amd64.deb"
next="$PWD/release/$pkg"
expected=fe9794e5ff0f09628670be09900a285f23b68f9a3970d6aaf040125ec92f4b81
# SHA256SUMS comes from the build. The old release is pinned independently above.
(cd release && grep -F "  $pkg" SHA256SUMS | sha256sum --check --strict -)
[[ $(dpkg-deb -f "$next" Package) == guanchao-stock-p1 ]]
next_version=$(dpkg-deb -f "$next" Version)
[[ $next_version == 1.0.0~alpha.1.p1.9.11 ]]

dir=$(mktemp -d /tmp/gc-deb-XXXXXXXXXX)
trap 'rm -rf -- "$dir"' EXIT
mkdir -m 700 "$dir/fixture"
chmod 755 "$dir"
url="https://github.com/agtaguero/Stock/releases/download/v$previous/$old"
curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location \
  --retry 2 --max-time 180 --output "$dir/$old" "$url"
echo "$expected  $dir/$old" | sha256sum --check --strict -
[[ $(dpkg-deb -f "$dir/$old" Package) == guanchao-stock-p1 ]]
old_version=$(dpkg-deb -f "$dir/$old" Version)
[[ $old_version == 1.0.0~alpha.1.p1.9.10 ]]
dpkg --compare-versions "$old_version" lt "$next_version"
echo "Debian upgrade order verified: $old_version < $next_version"
chmod 644 "$dir/$old"

function check_installed_profile() {
  [[ $(stat -c '%u:%a' /opt/guanchao-stock-p1/chrome-sandbox) == '0:4755' ]]
  [[ $(/opt/guanchao-stock-p1/resources/backend/stock-server --version) == "$1" ]]
  xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings \
    tests/platform/local-upgrade.mjs "$2" "$dir/fixture"
}

sudo -n apt-get install -y --no-install-recommends "$dir/$old"
check_installed_profile "$previous" --seed
sudo -n apt-get install -y --no-install-recommends "$next"
check_installed_profile "$current" --verify
# Restore the original backup to a new isolated folder, not the upgraded profile.
sudo -n apt-get install -y --no-install-recommends --allow-downgrades "$dir/$old"
check_installed_profile "$previous" --rollback
# The normal 'install' step immediately follows and verifies the candidate again.
echo "Installed upgrade and isolated rollback passed on $PRETTY_NAME."
