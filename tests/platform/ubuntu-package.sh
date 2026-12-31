#!/usr/bin/env bash
# Compare the installed desktop and standalone service from one trusted CI build.
set -euo pipefail
cd "$(dirname "$0")/../.."
release=${1:-release}
app=/opt/guanchao-stock-p1
[[ "$(id -u)" != 0 && -x /usr/bin/guanchao-stock-p1 ]]
version=$(node -p 'require("./package.json").version')
deb="$release/guanchao-stock-p1-$version-linux-amd64.deb"
archive="$release/stock-server-$version-linux-amd64.tar.gz"
test "$(dpkg-deb -f "$deb" Version)" = "$(dpkg-query -W -f='${Version}' guanchao-stock-p1)"
test "$(dpkg --print-architecture)" = amd64
test "$(readlink -e /usr/bin/guanchao-stock-p1)" = "$app/guanchao-stock-p1"
menu=/usr/share/applications/guanchao-stock-p1.desktop
grep -Fxq "Exec=$app/guanchao-stock-p1" "$menu"
grep -Fxq 'StartupWMClass=guanchao-stock-p1' "$menu"
grep -Fxq 'Name[zh_CN]=观潮研究演练 P1' "$menu"
grep -Fxq 'Icon=guanchao-stock-p1' "$menu"
test -s /usr/share/icons/hicolor/512x512/apps/guanchao-stock-p1.png
test "$(stat -c '%u:%a' "$app/chrome-sandbox")" = '0:4755'
test "$("$app/resources/backend/stock-server" --version)" = "$version"
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
tar -xzf "$archive" -C "$temp"
diff -qr --no-dereference "$temp/stock-server" "$app/resources/backend"
python3 infrastructure/packaging/verify_server.py "$temp/stock-server/stock-server"
