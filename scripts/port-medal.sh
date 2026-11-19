#!/usr/bin/env sh
# Regenerates packages/ui/src/medal.js (ESM) from design/medal.js (UMD). Run from the repo root.
set -e
OUT=packages/ui/src/medal.js
{
  echo "// Generated from design/medal.js (ESM port, same output). Do not hand-edit drawing logic: change design/medal.js and re-run scripts/port-medal.sh."
  sed -e '/^(function (root) {$/d' -e '/^  var api = { medal: medal/,$d' design/medal.js
  echo
  echo "export { medal, medalColors, THEME_UI, TIER, EMBLEMS, EMBLEM_NAMES };"
} > "$OUT"
echo "wrote $OUT"
