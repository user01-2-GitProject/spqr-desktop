#!/bin/sh
# SPQR Desktop launcher: the Hermes Desktop fork running on the SPQR engine.
# The engine (spqr-engine/server.mjs) answers the app's backend requests itself, so Hermes
# does not need to be installed or running. SPQR_ENGINE=hermes uses the old Hermes backend.
app="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$app/dist/electron-main.mjs" ] || { echo "spqr-desktop: no built app found in $app" >&2; exit 1; }
cd "$app" || exit 1
export HERMES_DESKTOP_APP_NAME="SPQR Desktop"
export HERMES_DESKTOP_USER_DATA_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/SPQR Desktop"
export HERMES_HOME="$HERMES_DESKTOP_USER_DATA_DIR/hermes-home"
export HERMES_DESKTOP_ISOLATED_BACKEND=1

if [ "${SPQR_ENGINE:-spqr}" = hermes ]; then
  exec ./node_modules/.bin/electron . "$@"
fi

export SPQR_ENGINE_HOME="$HERMES_DESKTOP_USER_DATA_DIR/engine"
mkdir -p "$SPQR_ENGINE_HOME"
token="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
ready="$SPQR_ENGINE_HOME/ready.$$"
SPQR_ENGINE_TOKEN="$token" node spqr-engine/server.mjs --port 0 --exit-when-idle > "$ready" 2>> "$SPQR_ENGINE_HOME/engine.log" &
trap 'rm -f "$ready"' EXIT INT TERM

port=""
for _ in $(seq 1 50); do
  port="$(sed -n 's/^SPQR_ENGINE_READY port=//p' "$ready" 2>/dev/null)"
  [ -n "$port" ] && break
  sleep 0.1
done
[ -n "$port" ] || { echo "spqr-desktop: the SPQR engine did not start (see $SPQR_ENGINE_HOME/engine.log)" >&2; exit 1; }

export HERMES_DESKTOP_REMOTE_URL="http://127.0.0.1:$port"
export HERMES_DESKTOP_REMOTE_TOKEN="$token"
./node_modules/.bin/electron . "$@"
