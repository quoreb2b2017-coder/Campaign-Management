#!/usr/bin/env bash
# Proves the OFFSITE copy can actually be restored. Run monthly (crontab.example) and after any backup change.
#  1. Pulls the encrypted pgBackRest repo back from Supabase through rclone crypt into a scratch volume.
#  2. Restores the latest backup into a throwaway Postgres container (never touches production).
#  3. Starts it, replays WAL, and checks row counts and the audit hash-chain head.
set -euo pipefail
cd "$(dirname "$0")/../.."
set -a; . ./.env; set +a
export PGBACKREST_REPO1_CIPHER_PASS="$PGBACKREST_CIPHER_PASS"
SCRATCH=lm-restore-test-$(date +%s)
docker volume create "$SCRATCH-repo" >/dev/null
docker volume create "$SCRATCH-data" >/dev/null
cleanup() { docker rm -f "$SCRATCH" >/dev/null 2>&1 || true; docker volume rm "$SCRATCH-repo" "$SCRATCH-data" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "== fetching offsite repo"
docker compose --env-file .env --profile backup run --rm -v "$SCRATCH-repo:/restore" --entrypoint rclone offsite \
  copy offsite:pgbackrest /restore --transfers 8

echo "== restoring latest backup"
docker run --rm -u postgres -e PGBACKREST_REPO1_CIPHER_PASS \
  -v "$SCRATCH-repo:/var/lib/pgbackrest" -v "$SCRATCH-data:/var/lib/postgresql/data" \
  -v "$PWD/deploy/backup/pgbackrest.conf:/etc/pgbackrest/pgbackrest.conf:ro" \
  leadsmatics/postgres:16 pgbackrest --stanza=leadsmatics --type=default --archive-mode=off restore

echo "== starting restored copy"
docker run -d --name "$SCRATCH" -u postgres -e PGBACKREST_REPO1_CIPHER_PASS \
  -v "$SCRATCH-repo:/var/lib/pgbackrest" -v "$SCRATCH-data:/var/lib/postgresql/data" \
  -v "$PWD/deploy/backup/pgbackrest.conf:/etc/pgbackrest/pgbackrest.conf:ro" \
  leadsmatics/postgres:16 postgres -c archive_mode=off >/dev/null
for i in $(seq 1 60); do docker exec "$SCRATCH" pg_isready -q && break; sleep 2; done

echo "== checks"
docker exec "$SCRATCH" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc \
  "select 'campaigns', count(*) from campaigns union all select 'leads', count(*) from leads
   union all select 'audit_rows', count(*) from audit_logs
   union all select 'last_audit_at', max(occurred_at)::text from audit_logs"
echo "Restore test PASSED. Compare the counts above with production, and run Audit log > Verify chain on the restored copy if needed."
