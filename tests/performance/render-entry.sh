#!/usr/bin/env bash
# Manual, same-source comparison. Normal user, private fixture tree and installed sandbox.
set -euo pipefail
cd "$(dirname "$0")/../.."
home=/opt/guanchao-stock-p1
binary=guanchao-stock-p1
[[ ${RUNNER_OS:-} == Linux && ${GITHUB_REPOSITORY:-} == agtaguero/Stock ]]
[[ -x $home/$binary && $(id -u) != 0 && ${GUANCHAO_TEST_CONTAINER:-} != 1 ]]
[[ -n ${RUNNER_TEMP:-} && ${GITHUB_SHA:-} == "$(git rev-parse HEAD)" ]]
[[ $(stat -c '%u:%a' "$home/chrome-sandbox") == 0:4755 ]]
umask 077
work=$(mktemp -d "$RUNNER_TEMP/guanchao-view.XXXXXXXX")
# Nothing in these temporary directories is a publishable application.
runtime="$work/runtime"
mkdir -p "$runtime/resources"
for item in "$home"/*; do
    name=${item##*/}
    if [[ $name == "$binary" ]]; then
        cp "$item" "$runtime/$binary"
    elif [[ $name != resources ]]; then
        ln -s "$item" "$runtime/$name"
    fi
done
for item in "$home"/resources/*; do
    name=${item##*/}
    if [[ $name != app.asar ]]; then ln -s "$item" "$runtime/resources/$name"; fi
done
cmp "$home/$binary" "$runtime/$binary"
[[ $(stat -Lc '%u:%a' "$runtime/chrome-sandbox") == 0:4755 ]]
cp "$home/resources/app.asar" "$work/b.asar"
cp -a out/renderer "$work/min"
mv out "$work/packaged"
restore_build() {
    if [[ -d out ]]; then mv out "$work/plain"; fi
    mv "$work/packaged" out
}
trap restore_build EXIT
pnpm exec electron-vite build --config tests/performance/render-plain.mts
diff -qr "$work/packaged/main" out/main
diff -qr "$work/packaged/preload" out/preload
pnpm exec electron-builder --config infrastructure/packaging/desktop.yml --linux --dir --x64 --publish never --config.directories.output="$work/comparison"
cp "$work/comparison/linux-unpacked/resources/app.asar" "$work/a.asar"
trap - EXIT
restore_build
# Run exactly the same executable and service; change only the resource archive.
xvfb-run -a -s '-screen 0 1728x1080x24 -nolisten tcp' node --no-warnings tests/performance/render-entry.mjs "$work" > "$RUNNER_TEMP/view.jsonl"
cmp "$home/resources/app.asar" "$work/b.asar"
(cd release && sha256sum --check --strict SHA256SUMS)
.venv/bin/python -m tests.performance.render_entry "$RUNNER_TEMP/view.jsonl"
