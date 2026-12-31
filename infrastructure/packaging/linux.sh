#!/usr/bin/env bash
# Build one preview for Ubuntu 22.04 and 24.04 amd64.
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
.venv/bin/python infrastructure/packaging/check_abi.py build/desktop/linux-unpacked
bash infrastructure/packaging/deb.sh
