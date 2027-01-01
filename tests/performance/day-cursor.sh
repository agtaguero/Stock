#!/usr/bin/env bash
# Two otherwise identical source builds. No packaged files or profiles are modified.
set -euo pipefail
root=$(pwd)
before=${1:?supply path to the original DayChart.tsx}
result=${2:?supply a new JSONL destination}
[[ $result = /* && ! -e $result && -z ${GUANCHAO_APP:-} ]]
component=apps/desktop/renderer/quotes/DayChart.tsx
echo "e9634d9827dc4bbab97f97b5a8d042029a14ea9c91f1cf1477ded395b8e9178e  $before" | sha256sum --check --strict
echo "5ecfff3be470ee0746181a51dfe9f4fb62acd663c6078b878c7e85647a945386  $component" | sha256sum --check --strict
work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/day-cursor.XXXXXXXX")
for variant in before after; do
  dest=$work/$variant
  mkdir "$dest"
  git archive HEAD apps/__init__.py apps/desktop electron.vite.config.ts package.json tsconfig.json | tar -x -C "$dest"
  for src in apps/server node_modules .venv packages services docs; do
    ln -s "$root/$src" "$dest/$src"
  done
  if [[ $variant == before ]]; then
    cp "$before" "$dest/$component"
  else
    cmp "$component" "$dest/$component"
  fi
  (cd "$dest" && node_modules/.bin/electron-vite build > "$work/$variant.log")
done
# Store only the timings, order, source digest and number of intercepted calls.
printf '{"commit":"%s","pairs":8}\n' "$(git rev-parse HEAD)" > "$result"
for pair in {1..8}; do
  order=(before after)
  if (( pair % 4 == 2 || pair % 4 == 3 )); then order=(after before); fi
  for variant in "${order[@]}"; do
    echo "Pair $pair · $variant"
    (
      cd "$work/$variant"
      node --no-warnings "$root/tests/performance/day-cursor.mjs" "$variant" "$pair"
    ) >> "$result"
  done
done
printf '{"completed":16}\n' >> "$result"
.venv/bin/python -m tests.performance.day_cursor "$result"
