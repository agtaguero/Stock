#!/usr/bin/env bash
# Build a Linux x86-64 preview. All runtime dependencies stay in /opt/guanchao-stock-p1.
set -euo pipefail
umask 022
cd "$(dirname "$0")/../.."
if [[ "$(uname -s)-$(uname -m)" != Linux-x86_64 ]]; then
  echo 'This package targets Linux amd64.' >&2
  exit 1
fi
version=$(node -p 'require("./package.json").version')
pnpm build
bash infrastructure/packaging/server.sh
test "$(build/runtime/stock-server/stock-server --version)" = "$version"
.venv/bin/python infrastructure/packaging/notices.py desktop build/Desktop-NOTICES.txt
pnpm exec electron-builder --config infrastructure/packaging/desktop.yml --linux --dir --x64 --publish never
bash infrastructure/packaging/deb.sh
