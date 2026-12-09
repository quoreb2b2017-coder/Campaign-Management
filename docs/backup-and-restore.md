> **Outdated:** Leadsmatics now runs on Supabase only (see [database.md](database.md)). Database backups are taken by
> Supabase; the pgBackRest/MinIO procedure below applied to the old self-hosted stack.

# Backup and restore

Production data stays on Quore's server. Supabase is used **only** as an encrypted offsite copy, in a
Supabase project created just for backups (no app traffic, no database use).

## What is backed up

| Data | How | Where |
|---|---|---|
| PostgreSQL (everything except files) | pgBackRest: weekly full, daily differential, 4-hourly incremental, continuous WAL archiving (point-in-time recovery). Repo encrypted with AES-256 (`PGBACKREST_CIPHER_PASS`). | `pgbackrest-repo` volume on the server (mount it on a separate disk/NAS) |
| Files (documents, imports, delivery files) | MinIO bucket with versioning on | `miniodata` volume |
| Offsite copy of both | `rclone sync` through an rclone **crypt** remote (contents and file names encrypted) | Supabase Storage bucket via its S3-compatible endpoint |
| Configuration | `.env`, `deploy/nginx/certs` | Password manager / secure share — not in the offsite bucket |

Retention: 4 full backups (≈ 4 weeks) with their differentials; offsite replaced/deleted objects are kept 30 days.

## Set up Supabase as the offsite target

1. Create a new Supabase project (e.g. `quore-leadsmatics-backup`) in the region closest to the office.
2. Storage → create a **private** bucket `leadsmatics-backup`.
3. Storage → S3 Connection → enable, copy the **endpoint** and **region**, create an **access key**.
   S3 access keys bypass row-level security and give full access to Storage: keep them only in the server's `.env`.
4. Create two long random passphrases and obscure them for rclone:
   `docker run --rm rclone/rclone obscure 'passphrase'` → `RCLONE_CRYPT_PASSWORD_OBSCURED`, `RCLONE_CRYPT_SALT_OBSCURED`.
   Save the original passphrases in the password manager.
5. Run `deploy/backup/offsite-sync.sh` once by hand and check the bucket shows encrypted names only.

## Schedule

Install `deploy/backup/crontab.example` for the deploy user. It runs the backups, the offsite sync twice a day,
and a monthly restore test.

## Restore test (do not skip)

`deploy/backup/restore-test.sh` downloads the offsite copy from Supabase, restores it into a throwaway
container and prints row counts. A backup that has never been restored is a hope, not a backup.

## Disaster recovery

**Server lost, Supabase copy intact** (RPO ≤ 12 h for files, ≤ last offsite sync for DB; RTO ≈ 2–4 h):

1. Build a new server (deployment.md steps 1–2) with the saved `.env` and certificates.
2. `docker compose --env-file .env build && docker compose --env-file .env up -d postgres minio`
3. Pull the encrypted repo back:
   `docker compose --env-file .env --profile backup run --rm --entrypoint rclone -v leadsmatics_pgbackrest-repo:/restore offsite copy offsite:pgbackrest /restore`
4. Stop postgres, empty its data volume, restore:
   `docker compose --env-file .env run --rm -u postgres postgres pgbackrest --stanza=leadsmatics restore`
5. Restore files: `... run --rm --entrypoint rclone offsite sync offsite:documents minio:$MINIO_BUCKET`
6. `docker compose --env-file .env up -d`, sign in, run **Audit log → Verify chain**.

**Point-in-time recovery** (e.g. bad import at 14:05): restore with
`pgbackrest --stanza=leadsmatics --type=time "--target=2026-11-13 14:00:00+05:30" --target-action=promote restore`
on a copy first, compare, then on production during a maintenance window.
