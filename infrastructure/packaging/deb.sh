#!/usr/bin/env bash
set -euo pipefail
umask 022
cd "$(dirname "$0")/../.."
version=$(node -p 'require("./package.json").version')
debian_version="${version/-/\~}"
root=$(mktemp -d "$PWD/build/guanchao-deb.XXXXXXXX")
trap 'rm -rf -- "$root"' EXIT
chmod 755 "$root"
install -d "$root"/{DEBIAN,opt,usr/bin,usr/share/applications,usr/share/icons/hicolor/512x512/apps}
app="$root/opt/guanchao-stock-p1"
cp -a build/desktop/linux-unpacked "$app"
test -x "$app/guanchao-stock-p1"
test -x "$app/resources/backend/stock-server"
test "$("$app/resources/backend/stock-server" --version)" = "$version"
chmod -R a+rX,go-w "$app"
# Chrome's unmodified sandbox helper must be owned by root on installed systems.
chmod 4755 "$app/chrome-sandbox"
ln -s /opt/guanchao-stock-p1/guanchao-stock-p1 "$root/usr/bin/guanchao-stock-p1"
install -m644 infrastructure/packaging/guanchao-stock.desktop "$root/usr/share/applications/guanchao-stock-p1.desktop"
install -m644 infrastructure/packaging/guanchao.png "$root/usr/share/icons/hicolor/512x512/apps/guanchao-stock-p1.png"
cat > "$root/DEBIAN/control" <<EOF
Package: guanchao-stock-p1
Version: $debian_version
Architecture: amd64
Section: office
Priority: optional
Maintainer: agtaguero <agtaguero@users.noreply.github.com>
Homepage: https://github.com/agtaguero/Stock
Installed-Size: $(du -sk "$root/opt" | cut -f1)
Depends: libc6 (>= 2.35), libgcc-s1, libstdc++6 (>= 12), libasound2t64 | libasound2, libatk-bridge2.0-0t64 | libatk-bridge2.0-0, libatk1.0-0t64 | libatk1.0-0, libatspi2.0-0t64 | libatspi2.0-0, libcairo2, libcups2t64 | libcups2, libdbus-1-3, libdrm2, libexpat1, libgbm1, libglib2.0-0t64 | libglib2.0-0, libgtk-3-0t64 | libgtk-3-0, libnspr4, libnss3, libpango-1.0-0, libx11-6, libxcb1, libxcomposite1, libxdamage1, libxext6, libxfixes3, libxkbcommon0, libxrandr2, libxss1, libxtst6, fonts-noto-cjk, ca-certificates
Description: Guanchao Stock P1 delayed quotes and research preview
 Offline disclosure rehearsal, receipt verification, local watchlists and replay.
 Local daily files and manually started checks with synthetic disclosures.
 Optional personal delayed quotes fetched only on user request.
 No bundled market data, API keys, brokerage or real trading functionality.
EOF
archive="release/guanchao-stock-p1-${version}-linux-amd64.deb"
dpkg-deb --root-owner-group -Zxz -z4 --build "$root" "$archive"
dpkg-deb --info "$archive"
(cd release && sha256sum "guanchao-stock-p1-${version}-linux-amd64.deb" "stock-server-${version}-linux-amd64.tar.gz" > SHA256SUMS && sha256sum --check --strict SHA256SUMS)
