#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="$ROOT_DIR/deploy/backups"
mkdir -p "$BACKUP_DIR"

umask 077
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
OUT_FILE="$BACKUP_DIR/lifelens_${TIMESTAMP}.sql.gz"

docker compose -f "$ROOT_DIR/docker-compose.prod.yml" --env-file "$ROOT_DIR/.env.prod" \
  exec -T db pg_dump -U lifelens lifelens_db | gzip > "$OUT_FILE"

chmod 600 "$OUT_FILE"
find "$BACKUP_DIR" -name 'lifelens_*.sql.gz' -mtime +30 -delete

echo "Backup saved to $OUT_FILE"
