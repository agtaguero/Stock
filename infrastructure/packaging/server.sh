#!/usr/bin/env bash
set -euo pipefail
umask 022
cd "$(dirname "$0")/../.."
if [[ "$(uname -s)-$(uname -m)" != Linux-x86_64 ]]; then
  echo 'This build targets Linux amd64.' >&2
  exit 1
fi
export PYINSTALLER_CONFIG_DIR="$PWD/build/pyinstaller/cache"
mkdir -p build/pyinstaller release
.venv/bin/python -m services.market.tape_pack build/pyinstaller/tape
.venv/bin/python -m PyInstaller \
  --noconfirm --onedir --noupx --log-level WARN \
  --specpath build/pyinstaller --workpath build/pyinstaller/work --distpath build/runtime \
  --name stock-server --paths "$PWD" \
  --hidden-import _polars_runtime_compat._polars_runtime --copy-metadata polars-runtime-compat \
  --exclude-module _polars_runtime_32 --exclude-module _polars_runtime_64 \
  --add-data "$PWD/build/pyinstaller/tape:services/market/tape" \
  --add-data "$PWD/services/market/trial_v32.json:services/market" \
  --add-data "$PWD/services/research/disclosures.json:services/research" \
  --collect-all tzdata --hidden-import tzdata.zoneinfo.Asia \
  --hidden-import _duckdb --hidden-import sqlalchemy.dialects.sqlite.pysqlite \
  --hidden-import uvicorn.protocols.websockets.websockets_sansio_impl \
  --hidden-import uvicorn.protocols.http.h11_impl --hidden-import uvicorn.lifespan.on \
  --exclude-module tkinter --exclude-module IPython --exclude-module pytest \
  --exclude-module hypothesis --exclude-module pyright --exclude-module httpx \
  infrastructure/packaging/launcher.py
# PyInstaller collects the build host's C++ runtimes. Load the two Ubuntu
# system libraries instead, for both the tarball and the desktop backend.
for library in libstdc++.so.6 libgcc_s.so.1; do
  collected="build/runtime/stock-server/_internal/$library"
  if [[ -f "$collected" || -L "$collected" ]]; then
    mv -f -- "$collected" "build/pyinstaller/$library"
  fi
done
.venv/bin/python infrastructure/packaging/check_abi.py build/runtime/stock-server
.venv/bin/python infrastructure/packaging/notices.py server build/runtime/stock-server/THIRD-PARTY-NOTICES.txt
chmod -R a+rX,go-w build/runtime/stock-server
version=$(build/runtime/stock-server/stock-server --version)
.venv/bin/python infrastructure/packaging/verify_server.py build/runtime/stock-server/stock-server
tar -C build/runtime --owner=0 --group=0 --numeric-owner -czf "release/stock-server-${version}-linux-amd64.tar.gz" stock-server
