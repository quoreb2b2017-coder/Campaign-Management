#!/bin/sh
# Executed inside the rclone/rclone container. Remotes come from RCLONE_CONFIG_* environment variables.
set -eu
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
echo "[$STAMP] database backups -> offsite:pgbackrest"
rclone sync /pgbackrest offsite:pgbackrest --checksum --transfers 4 --backup-dir "offsite:_replaced/$STAMP/pgbackrest"
echo "[$STAMP] documents -> offsite:documents"
rclone sync "minio:${MINIO_BUCKET}" offsite:documents --checksum --transfers 8 --backup-dir "offsite:_replaced/$STAMP/documents"
echo "[$STAMP] verify"
rclone check /pgbackrest offsite:pgbackrest --one-way --size-only
# Keep replaced/deleted objects for 30 days, then let them go.
rclone delete offsite:_replaced --min-age 30d --rmdirs || true
echo "[$STAMP] offsite sync complete"
