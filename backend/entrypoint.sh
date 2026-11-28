#!/bin/sh
set -e

if [ "${RUN_MIGRATIONS:-true}" != "false" ] && [ "${1:-}" = "uvicorn" ]; then
    echo "Running Alembic database migrations..."
    alembic upgrade head
fi

exec "$@"
