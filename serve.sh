#!/usr/bin/env sh
# Sirve la app solo en tu equipo (127.0.0.1). localhost cuenta como "contexto seguro",
# así que funcionan el modo offline, la instalación y las notificaciones.
cd "$(dirname "$0")" || exit 1
PUERTO="${1:-8080}"
echo "Abre http://localhost:$PUERTO en Chrome, Edge o Firefox (Ctrl+C para detener)"
exec python3 -m http.server "$PUERTO" --bind 127.0.0.1
