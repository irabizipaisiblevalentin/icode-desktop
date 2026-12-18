#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAGE_DIR="$ROOT_DIR/.asar-stage"
ASAR_OUT="$ROOT_DIR/app.asar"

if ! command -v npx >/dev/null 2>&1; then
  echo "npx is required to repack app.asar" >&2
  exit 1
fi

rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR"
cp "$ROOT_DIR/package.json" "$STAGE_DIR/package.json"
cp -R "$ROOT_DIR/out" "$STAGE_DIR/out"

echo "Packing $STAGE_DIR -> $ASAR_OUT"
npx -y asar@3.2.0 pack "$STAGE_DIR" "$ASAR_OUT"
rm -rf "$STAGE_DIR"
echo "Done: $ASAR_OUT"
