#!/bin/sh
# Source-tree launcher for the SPQR desktop app. The app owns its local engine
# in-process, so the launcher does not start another service or override routes.
app="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$app/dist/electron-main.mjs" ] || { echo "spqr: no built app found in $app" >&2; exit 1; }
cd "$app" || exit 1
export SPQR_DESKTOP=1
export HERMES_DESKTOP_APP_NAME="SPQR"
if [ -z "${HERMES_DESKTOP_USER_DATA_DIR:-}" ]; then
  export HERMES_DESKTOP_USER_DATA_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/SPQR Desktop"
fi
if [ -z "${SPQR_HOME:-}" ]; then
  export SPQR_HOME="$HOME/.spqr"
fi
exec ./node_modules/.bin/electron . "$@"
