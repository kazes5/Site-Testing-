#!/usr/bin/env bash
# Starts Site Explorer (http://localhost:3000) and the built-in test site
# (http://127.0.0.1:4400) in the background. Logs and PIDs go to .run/.
# Usage: ./start.sh            # app + test site
#        ./start.sh app        # app only
#        ./start.sh fixture    # test site only
# Stop with ./stop.sh
set -euo pipefail
cd "$(dirname "$0")"

RUN_DIR=.run
APP_PORT=${APP_PORT:-3000}
FIXTURE_PORT=${FIXTURE_PORT:-4400}
mkdir -p "$RUN_DIR"

[ -d node_modules ] || { echo "Installing dependencies..."; npm install; }

port_busy() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

start() { # name port command...
  local name=$1 port=$2; shift 2
  local pidfile="$RUN_DIR/$name.pid" log="$RUN_DIR/$name.log"
  if [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
    echo "$name already running (pid $(cat "$pidfile"))"; return
  fi
  if port_busy "$port"; then
    echo "$name: port $port is already in use - not starting (run ./stop.sh first?)"; return
  fi
  nohup "$@" >"$log" 2>&1 &
  echo $! >"$pidfile"
  for _ in $(seq 1 60); do
    port_busy "$port" && { echo "$name running on port $port (log: $log)"; return; }
    kill -0 "$(cat "$pidfile")" 2>/dev/null || break
    sleep 1
  done
  echo "$name failed to start - last lines of $log:"; tail -n 20 "$log"; rm -f "$pidfile"; return 1
}

what=${1:-all}
case "$what" in
  all|fixture) start fixture "$FIXTURE_PORT" npm run fixture -- --port "$FIXTURE_PORT" ;;
esac
case "$what" in
  all|app) start app "$APP_PORT" npx next dev -p "$APP_PORT" ;;
esac
case "$what" in all|app|fixture) ;; *) echo "Usage: $0 [all|app|fixture]"; exit 1 ;; esac

echo
echo "App:       http://localhost:$APP_PORT"
echo "Test site: http://127.0.0.1:$FIXTURE_PORT/"
