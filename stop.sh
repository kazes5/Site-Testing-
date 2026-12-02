#!/usr/bin/env bash
# Stops what ./start.sh started.
# Usage: ./stop.sh [all|app|fixture]
set -uo pipefail
cd "$(dirname "$0")"

RUN_DIR=.run
APP_PORT=${APP_PORT:-3000}
FIXTURE_PORT=${FIXTURE_PORT:-4400}

kill_tree() { # pid signal
  local child
  for child in $(pgrep -P "$1" 2>/dev/null); do kill_tree "$child" "$2"; done
  kill "-$2" "$1" 2>/dev/null
}

stop() { # name port
  local name=$1 port=$2 pidfile="$RUN_DIR/$1.pid" pid stopped=0
  if [ -f "$pidfile" ]; then
    pid=$(cat "$pidfile")
    if kill -0 "$pid" 2>/dev/null; then
      kill_tree "$pid" TERM
      for _ in $(seq 1 10); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
      kill -0 "$pid" 2>/dev/null && kill_tree "$pid" KILL
      stopped=1
    fi
    rm -f "$pidfile"
  fi
  # Anything still listening on the port (e.g. started by hand with npm run dev)
  local left; left=$(lsof -nP -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null)
  if [ -n "$left" ]; then kill $left 2>/dev/null; sleep 1; stopped=1; fi
  if [ $stopped = 1 ]; then echo "$name stopped"; else echo "$name was not running"; fi
}

case "${1:-all}" in
  all) stop app "$APP_PORT"; stop fixture "$FIXTURE_PORT" ;;
  app) stop app "$APP_PORT" ;;
  fixture) stop fixture "$FIXTURE_PORT" ;;
  *) echo "Usage: $0 [all|app|fixture]"; exit 1 ;;
esac
