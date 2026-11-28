#!/usr/bin/env bash
# Copia da pasta mobilidade/ (zip da organização) só o que o servidor usa (~60 MB) para ./dados.
set -euo pipefail
ORIGEM="${1:-../mobilidade}"
DESTINO="$(dirname "$0")/../dados"
mkdir -p "$DESTINO/referencias" "$DESTINO/historico"
cp "$ORIGEM/referencias/gtfs_schedule.zip" "$DESTINO/referencias/"
cp "$ORIGEM"/historico/chegadas-observadas-2026-11-*.csv.gz "$DESTINO/historico/"
cp "$ORIGEM/historico/gps-2026-11-21.jsonl.xz" "$DESTINO/historico/"
du -sh "$DESTINO"
