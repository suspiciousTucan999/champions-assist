#!/usr/bin/env bash
# Bundles smogon/damage-calc (latest source) into one browser file.
# Usage: bash scripts/build-engine.sh <damage-calc checkout> <output.js>
set -euo pipefail
SRC="$1"; OUT="$2"
mkdir -p "$(dirname "$OUT")"
SHA=$(git -C "$SRC" rev-parse --short HEAD 2>/dev/null || echo unknown)
npx esbuild "$SRC/calc/src/index.ts" --bundle --format=iife --global-name=calc --platform=browser \
  --target=es2017 --minify --legal-comments=none "--define:exports.calculate=undefined" --outfile="$OUT.tmp"
{
  echo "/*! smogon/damage-calc @ $SHA (https://github.com/smogon/damage-calc)"
  echo " * MIT License. Copyright (c) 2013-2025 Honko and other contributors."
  echo " * Full licence text: THIRD_PARTY.txt */"
  cat "$OUT.tmp"
} > "$OUT"
rm -f "$OUT.tmp"
echo "engine $SHA -> $OUT ($(wc -c < "$OUT") bytes)"
