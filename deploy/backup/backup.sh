#!/usr/bin/env bash
# Usage: deploy/backup/backup.sh full|diff|incr
# Runs inside the postgres container as the postgres user. Called by cron (see crontab.example).
set -euo pipefail
TYPE="${1:-incr}"
cd "$(dirname "$0")/../.."
docker compose --env-file .env exec -T -u postgres postgres \
  pgbackrest --stanza=leadsmatics --type="$TYPE" backup
docker compose --env-file .env exec -T -u postgres postgres \
  pgbackrest --stanza=leadsmatics info
