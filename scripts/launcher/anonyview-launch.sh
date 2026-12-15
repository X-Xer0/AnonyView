#!/usr/bin/env bash
# AnonyView launcher (rofi/desktop entry friendly).
#
#   anonyview-launch.sh            start server (if needed) + open Brave app window
#   anonyview-launch.sh stop       stop the Brave app window and the server
#   anonyview-launch.sh watch <brave_pid> <server_pid>   internal watchdog (do not call directly)
#
# The browser runs with a dedicated profile dir in --app mode, i.e. as its own
# browser instance. The watchdog waits for that instance to exit (you close the
# AnonyView window) and then terminates the server. Closing other Brave windows
# of your normal profile does not affect this instance, and vice versa.

set -u

SOURCE="${BASH_SOURCE[0]}"
while [ -h "$SOURCE" ]; do
  DIR="$(cd -P "$(dirname "$SOURCE")" && pwd)"
  SOURCE="$(readlink "$SOURCE")"
  case "$SOURCE" in
    /*) ;;
    *) SOURCE="$DIR/$SOURCE" ;;
  esac
done
SCRIPT_DIR="$(cd -P "$(dirname "$SOURCE")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"

PORT="${ANONYVIEW_PORT:-8787}"
BASE_URL="http://127.0.0.1:${PORT}"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
STATE_HOME="${XDG_STATE_HOME:-$HOME/.local/state}"
RUNTIME_DIR="${XDG_RUNTIME_DIR:-/tmp}"
PROFILE_DIR="${ANONYVIEW_BRAVE_PROFILE:-$DATA_HOME/anonyview/brave-profile}"
RUN_DIR="$RUNTIME_DIR/anonyview"
LOG_DIR="$STATE_HOME/anonyview"
SERVER_LOG="$LOG_DIR/server.log"
SERVER_PID_FILE="$RUN_DIR/server.pid"
WATCHDOG_PID_FILE="$RUN_DIR/watchdog.pid"

notify() {
  if command -v notify-send >/dev/null 2>&1; then
    notify-send -a AnonyView AnonyView "$1" 2>/dev/null || true
  fi
}

server_healthy() {
  curl -s -m 2 "$BASE_URL/api/health" 2>/dev/null | grep -q '"ok":true'
}

brave_profile_pids() {
  pgrep -f "user-data-dir=$PROFILE_DIR" 2>/dev/null || true
}

oldest_brave_pid() {
  brave_profile_pids | sort -n | head -n 1
}

find_server_pid() {
  if [ -f "$SERVER_PID_FILE" ]; then
    local pid
    pid="$(cat "$SERVER_PID_FILE" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      echo "$pid"
      return
    fi
  fi
  pgrep -o -f "dist-server/server/index.js" 2>/dev/null || true
}

launch_browser() {
  local browser="${ANONYVIEW_BROWSER:-}"
  if [ -z "$browser" ]; then
    browser="$(command -v brave || command -v brave-browser || command -v chromium || command -v chromium-browser || true)"
  fi
  if [ -z "$browser" ]; then
    notify "No Brave/Chromium browser found to open AnonyView."
    return 1
  fi
  mkdir -p "$PROFILE_DIR"
  "$browser" --app="$BASE_URL" --user-data-dir="$PROFILE_DIR" --no-first-run --no-default-browser-check >/dev/null 2>&1 &
  echo $!
}

ensure_watchdog() {
  local brave_pid="$1" server_pid="$2"
  if [ -f "$WATCHDOG_PID_FILE" ]; then
    local existing
    existing="$(cat "$WATCHDOG_PID_FILE" 2>/dev/null || true)"
    if [ -n "$existing" ] && kill -0 "$existing" 2>/dev/null; then
      return 0
    fi
  fi
  mkdir -p "$RUN_DIR" "$LOG_DIR"
  nohup "$SCRIPT_DIR/$(basename "$SOURCE")" watch "${brave_pid:-0}" "${server_pid:-0}" >>"$LOG_DIR/watchdog.log" 2>&1 &
  echo $! > "$WATCHDOG_PID_FILE"
}

terminate_server() {
  local server_pid="$1"
  [ -n "$server_pid" ] && [ "$server_pid" != "0" ] || {
    rm -f "$SERVER_PID_FILE" "$WATCHDOG_PID_FILE"
    return 0
  }
  kill "$server_pid" 2>/dev/null || true
  local waited=0
  while kill -0 "$server_pid" 2>/dev/null && [ "$waited" -lt 5 ]; do
    sleep 1
    waited=$((waited + 1))
  done
  kill -9 "$server_pid" 2>/dev/null || true
  rm -f "$SERVER_PID_FILE" "$WATCHDOG_PID_FILE"
}

watch_mode() {
  local brave_pid="$1" server_pid="$2"
  if [ -n "$brave_pid" ] && [ "$brave_pid" != "0" ]; then
    while kill -0 "$brave_pid" 2>/dev/null; do
      sleep 1
    done
  fi
  # Brave's launcher wrapper may fork: also wait until no process uses the dedicated profile.
  while [ -n "$(brave_profile_pids)" ]; do
    sleep 1
  done
  terminate_server "$server_pid"
}

stop_mode() {
  local server_pid
  server_pid="$(find_server_pid)"
  if [ -f "$WATCHDOG_PID_FILE" ]; then
    local wpid
    wpid="$(cat "$WATCHDOG_PID_FILE" 2>/dev/null || true)"
    [ -n "$wpid" ] && kill "$wpid" 2>/dev/null || true
  fi
  pkill -f "user-data-dir=$PROFILE_DIR" 2>/dev/null || true
  terminate_server "$server_pid"
  rm -f "$WATCHDOG_PID_FILE"
}

build_if_needed() {
  local build_marker="$REPO_DIR/dist-server/server/index.js"
  local rebuild=0
  if [ ! -f "$build_marker" ] || [ ! -f "$REPO_DIR/dist-ui/index.html" ]; then
    rebuild=1
  elif find "$REPO_DIR/server" "$REPO_DIR/ui/src" "$REPO_DIR/shared" "$REPO_DIR/domain" "$REPO_DIR/infra" -newer "$build_marker" -print -quit 2>/dev/null | grep -q .; then
    rebuild=1
  fi
  if [ "$rebuild" = "1" ]; then
    mkdir -p "$LOG_DIR"
    (cd "$REPO_DIR" && npm run build) >>"$LOG_DIR/build.log" 2>&1 || {
      notify "AnonyView build failed. See ~/.local/state/anonyview/build.log"
      return 1
    }
  fi
}

main_mode() {
  mkdir -p "$RUN_DIR" "$LOG_DIR" "$PROFILE_DIR"

  if server_healthy; then
    # Already running: just open (another) app window in the dedicated instance.
    launch_browser >/dev/null || true
    sleep 1
    ensure_watchdog "$(oldest_brave_pid)" "$(find_server_pid)"
    exit 0
  fi

  # A stale AnonyView browser window from a crashed session must not survive a restart.
  if [ -n "$(brave_profile_pids)" ]; then
    pkill -f "user-data-dir=$PROFILE_DIR" 2>/dev/null || true
    sleep 1
  fi

  if [ ! -d "$REPO_DIR/node_modules" ]; then
    (cd "$REPO_DIR" && npm ci) >>"$LOG_DIR/build.log" 2>&1 || {
      notify "AnonyView dependency install failed. See ~/.local/state/anonyview/build.log"
      exit 1
    }
  fi

  build_if_needed || exit 1

  (
    cd "$REPO_DIR"
    PORT="$PORT" nohup node dist-server/server/index.js >>"$SERVER_LOG" 2>&1 &
    echo $! > "$SERVER_PID_FILE"
  )
  local server_pid
  server_pid="$(cat "$SERVER_PID_FILE")"

  local waited=0
  until server_healthy; do
    if ! kill -0 "$server_pid" 2>/dev/null || [ "$waited" -ge 15 ]; then
      notify "AnonyView server failed to start. See ~/.local/state/anonyview/server.log"
      terminate_server "$server_pid"
      exit 1
    fi
    sleep 1
    waited=$((waited + 1))
  done

  local browser_pid
  browser_pid="$(launch_browser)" || {
    terminate_server "$server_pid"
    exit 1
  }

  sleep 1
  local main_brave_pid
  main_brave_pid="$(oldest_brave_pid)"
  [ -n "$main_brave_pid" ] || main_brave_pid="$browser_pid"
  ensure_watchdog "$main_brave_pid" "$server_pid"
}

case "${1:-}" in
  watch) watch_mode "${2:-0}" "${3:-0}" ;;
  stop) stop_mode ;;
  "") main_mode ;;
  *) echo "usage: $(basename "$SOURCE") [stop]" >&2; exit 2 ;;
esac
