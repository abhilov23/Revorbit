#!/bin/sh
set -eu

REDIS_PORT="${REDIS_PORT:-6379}"
REDIS_DATA_DIR="${REDIS_DATA_DIR:-/data/redis}"
EMBEDDED_REDIS="${EMBEDDED_REDIS:-true}"
RUN_MIGRATIONS="${RUN_MIGRATIONS:-false}"

REDIS_PID=""
API_PID=""
WORKER_PID=""
SHUTTING_DOWN=0

shutdown() {
  if [ "$SHUTTING_DOWN" -eq 1 ]; then
    return
  fi
  SHUTTING_DOWN=1

  echo "[backend] Shutting down services..."

  if [ -n "$API_PID" ] && kill -0 "$API_PID" 2>/dev/null; then
    kill -TERM "$API_PID" 2>/dev/null || true
  fi

  if [ -n "$WORKER_PID" ] && kill -0 "$WORKER_PID" 2>/dev/null; then
    kill -TERM "$WORKER_PID" 2>/dev/null || true
  fi

  # Wait for API and Worker to drain HTTP requests and active BullMQ jobs
  # before stopping the embedded Redis instance they depend on.
  if [ -n "$API_PID" ]; then
    wait "$API_PID" 2>/dev/null || true
  fi
  if [ -n "$WORKER_PID" ]; then
    wait "$WORKER_PID" 2>/dev/null || true
  fi

  if [ -n "$REDIS_PID" ] && kill -0 "$REDIS_PID" 2>/dev/null; then
    redis-cli -h 127.0.0.1 -p "$REDIS_PORT" shutdown 2>/dev/null || kill -TERM "$REDIS_PID" 2>/dev/null || true
    wait "$REDIS_PID" 2>/dev/null || true
  fi
}

trap 'shutdown; exit 0' TERM INT

if [ "$EMBEDDED_REDIS" = "true" ] && [ -z "${REDIS_URL:-}" ]; then
  if ! mkdir -p "$REDIS_DATA_DIR" 2>/dev/null; then
    REDIS_DATA_DIR="/tmp/revorbit-redis"
    mkdir -p "$REDIS_DATA_DIR"
  fi

  echo "[backend] Starting embedded Redis on 127.0.0.1:${REDIS_PORT} (dir=${REDIS_DATA_DIR})..."
  set -- \
    --bind 127.0.0.1 \
    --port "$REDIS_PORT" \
    --dir "$REDIS_DATA_DIR" \
    --appendonly yes \
    --maxmemory-policy noeviction

  if [ -n "${REDIS_MAXMEMORY:-}" ]; then
    set -- "$@" --maxmemory "$REDIS_MAXMEMORY"
  fi

  redis-server "$@" &
  REDIS_PID=$!

  READY=0
  i=0
  while [ "$i" -lt 30 ]; do
    if redis-cli -h 127.0.0.1 -p "$REDIS_PORT" ping >/dev/null 2>&1; then
      READY=1
      break
    fi
    i=$((i + 1))
    sleep 1
  done

  if [ "$READY" -ne 1 ]; then
    echo "[backend] Embedded Redis failed to become ready" >&2
    shutdown
    exit 1
  fi
  echo "[backend] Embedded Redis is ready"
fi

if [ "$RUN_MIGRATIONS" = "true" ]; then
  echo "[backend] Running Prisma migrations..."
  pnpm --filter @revorbit/database exec prisma migrate deploy
fi

run_tsx_service() {
  cd "$1"
  if [ -x ./node_modules/.bin/tsx ]; then
    exec ./node_modules/.bin/tsx src/index.ts
  fi
  exec pnpm start
}

echo "[backend] Starting API and Worker..."
run_tsx_service apps/api &
API_PID=$!

run_tsx_service apps/worker &
WORKER_PID=$!

# POSIX-portable process supervision: if either API or Worker exits, tear down
# the other process and embedded Redis so the container orchestrator restarts cleanly.
while :; do
  if ! kill -0 "$API_PID" 2>/dev/null; then
    wait "$API_PID"
    EXIT_CODE=$?
    echo "[backend] API exited with code ${EXIT_CODE}" >&2
    shutdown
    exit "${EXIT_CODE:-1}"
  fi

  if ! kill -0 "$WORKER_PID" 2>/dev/null; then
    wait "$WORKER_PID"
    EXIT_CODE=$?
    echo "[backend] Worker exited with code ${EXIT_CODE}" >&2
    shutdown
    exit "${EXIT_CODE:-1}"
  fi

  if [ -n "$REDIS_PID" ] && ! kill -0 "$REDIS_PID" 2>/dev/null; then
    wait "$REDIS_PID"
    EXIT_CODE=$?
    echo "[backend] Embedded Redis exited with code ${EXIT_CODE}" >&2
    shutdown
    exit "${EXIT_CODE:-1}"
  fi

  sleep 2
done
