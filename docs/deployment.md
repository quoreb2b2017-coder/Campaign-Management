# On-premise deployment

Target: one Ubuntu Server 24.04 LTS machine (8 vCPU, 32 GB RAM, 500 GB SSD for data + a separate disk or
NAS for backups is a comfortable start for ~150 users), Docker Engine and the Compose plugin, reachable only
on the office network or over the company VPN. Nothing is exposed to the internet.

## 1. Prepare the server

```bash
sudo apt update && sudo apt -y upgrade
# Docker: https://docs.docker.com/engine/install/ubuntu/
sudo usermod -aG docker deploy
sudo ufw default deny incoming && sudo ufw allow from 10.0.0.0/8 to any port 443 proto tcp && sudo ufw allow OpenSSH && sudo ufw enable
sudo mkdir -p /opt/leadsmatics && sudo chown deploy: /opt/leadsmatics
```

Unpack the release into `/opt/leadsmatics`.

## 2. Configure

```bash
cd /opt/leadsmatics
cp .env.example .env && chmod 600 .env
```

Fill every value. Generate secrets with `openssl rand -base64 48`. Store `PGBACKREST_CIPHER_PASS` and the two
rclone passphrases in the company password manager — **backups cannot be restored without them.**

TLS: put `fullchain.pem` and `privkey.pem` for `PUBLIC_HOST` in `deploy/nginx/certs/` (internal CA, or a
public certificate if you use a real domain with DNS validation). Point internal DNS for `PUBLIC_HOST` at the server.

## 3. Start

```bash
docker compose --env-file .env build
docker compose --env-file .env up -d
docker compose --env-file .env run --rm migrate
docker compose --env-file .env run --rm seed                  # first install only: roles, templates, first admin
docker compose --env-file .env exec -u postgres postgres pgbackrest --stanza=leadsmatics stanza-create
docker compose --env-file .env exec -u postgres postgres pgbackrest --stanza=leadsmatics check
```

Open `https://PUBLIC_HOST`, sign in with `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`, choose a new password, then
**Administration → Users** to create everyone else.

## 4. Optional: Keycloak SSO with MFA

```bash
docker compose --env-file .env --profile sso up -d
```

Edit `deploy/keycloak/leadsmatics-realm.json` first so the redirect URI and web origin use your `PUBLIC_HOST`.
In the Keycloak admin console (`https://PUBLIC_HOST/auth`), copy the `leadsmatics-web` client secret into
`KEYCLOAK_CLIENT_SECRET`, set `KEYCLOAK_ISSUER=https://PUBLIC_HOST/auth/realms/leadsmatics`, and restart `api`.
The sign-in page then offers "Sign in with Quore single sign-on". TOTP is a default required action in the realm.

## 5. WAF

Nginx runs ModSecurity with the OWASP Core Rule Set. Start in `WAF_MODE=DetectionOnly`, watch
`docker compose logs nginx` for false positives during normal work (imports and delivery mapping are the
usual suspects), add exclusions if needed, then switch to `WAF_MODE=On` and restart nginx.

## 6. Upgrades

```bash
cd /opt/leadsmatics
deploy/backup/backup.sh incr                                   # fresh restore point first
# unpack the new release over the old one (keep .env and deploy/nginx/certs)
docker compose --env-file .env build
docker compose --env-file .env run --rm migrate
docker compose --env-file .env up -d
```

Migrations are forward-only. To roll back, restore the pre-upgrade backup (see backup-and-restore.md).

## 7. Operations checklist

- `docker compose ps` — all services healthy.
- `docker compose logs -f api worker` — application logs.
- Backups: `pgbackrest info` shows a backup less than 24 h old; the offsite log shows a successful sync.
- Monthly: restore test passes (`/var/log/leadsmatics-restore-test.log`).
- Quarterly: review users and roles; run **Audit log → Verify chain**.
- OS patches monthly; `docker compose pull` for base images, then rebuild.
