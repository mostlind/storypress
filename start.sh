#!/bin/sh
set -e

# Start Redis in the background
redis-server --daemonize yes --loglevel notice

# Wait for Redis to be ready
until redis-cli ping | grep -q PONG; do
  echo "Waiting for Redis..."
  sleep 0.5
done
echo "Redis ready"

WORKER_SUPERVISOR_PID=""
NEXT_PID=""

cleanup() {
  echo "Shutting down..."
  [ -n "$WORKER_SUPERVISOR_PID" ] && kill -TERM "$WORKER_SUPERVISOR_PID" 2>/dev/null || true
  [ -n "$NEXT_PID" ] && kill -TERM "$NEXT_PID" 2>/dev/null || true
  redis-cli shutdown nosave 2>/dev/null || true
  wait
}

trap 'cleanup; exit 0' TERM INT

# Supervise the BullMQ worker so unexpected crashes automatically restart
# instead of leaving Cloud Run serving traffic with a dead background worker.
(
  WPID=""
  trap '[ -n "$WPID" ] && kill -TERM "$WPID" 2>/dev/null || true; exit 0' TERM INT
  while true; do
    echo "Starting BullMQ worker..."
    node_modules/.bin/tsx jobs/worker.ts &
    WPID=$!
    set +e
    wait "$WPID"
    STATUS=$?
    set -e
    echo "Worker exited with status $STATUS — restarting in 2s..." >&2
    sleep 2
  done
) &
WORKER_SUPERVISOR_PID=$!

# Start Next.js (Cloud Run health-checks port 3000)
node server.js &
NEXT_PID=$!

set +e
wait "$NEXT_PID"
EXIT_CODE=$?
set -e

cleanup
exit "$EXIT_CODE"
