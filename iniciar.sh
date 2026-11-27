#!/usr/bin/env bash
# Abre o Pedalboard Digital no navegador (Linux / macOS)
cd "$(dirname "$0")"
URL=http://localhost:8765
( sleep 1; (xdg-open "$URL" || open "$URL") >/dev/null 2>&1 ) &
python3 -m http.server 8765
