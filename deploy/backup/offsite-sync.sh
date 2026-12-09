#!/usr/bin/env bash
# Mirrors the encrypted pgBackRest repo and the MinIO document bucket to Supabase Storage,
# through an rclone "crypt" remote so file contents AND names are encrypted before they leave the building.
# Runs the "offsite" compose service (rclone container on the private network).
set -euo pipefail
cd "$(dirname "$0")/../.."
docker compose --env-file .env --profile backup run --rm offsite
