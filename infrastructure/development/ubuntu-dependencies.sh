#!/usr/bin/env bash
# GitHub's ephemeral Ubuntu amd64 runners only. Limit network waits,
# never interrupt dpkg to recover from a slow mirror.
set -euo pipefail

release=${1:-noble}
packages=(openssl xvfb xauth x11-utils weston dbus-daemon fonts-noto-cjk curl)
case "$release" in
  noble) packages+=(sway libgtk-3-0t64 libasound2t64 libnss3 libgbm1 pandoc binutils) ;;
  jammy)
    packages+=(libgtk-3-0 libasound2 libnss3 libgbm1 libxss1 libxtst6 libcups2
               mutter libgl1-mesa-dri xwayland xclip xdotool openbox dbus-x11
               ibus ibus-gtk3 ibus-libpinyin python3-gi python3-pyatspi at-spi2-core)
    ;;
  *) echo "Unknown Ubuntu target: $release" >&2; exit 2 ;;
esac
options=(-o Acquire::Retries=1 -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20
         -o Acquire::Languages=none -o APT::Get::List-Cleanup=false)
install=(install -y --no-install-recommends)

fetch_ubuntu_packages() {
  sudo timeout --kill-after=15s "$1" apt-get "${options[@]}" --error-on=any update || return 1
  sudo timeout --kill-after=15s "$2" apt-get "${options[@]}" --download-only "${install[@]}" "${packages[@]}"
}

if ! fetch_ubuntu_packages 90s 150s; then
  echo "::warning::Runner mirror failed or exceeded the download budget. Retrying with the Ubuntu archives."
  mirror="$(cd -- "$(dirname -- "$0")" && pwd)/ubuntu-${release}.sources"
  test -r "$mirror"
  options+=(-o "Dir::Etc::sourcelist=$mirror" -o Dir::Etc::sourceparts=-)
  fetch_ubuntu_packages 120s 240s
fi

sudo apt-get "${options[@]}" --no-download "${install[@]}" "${packages[@]}"
