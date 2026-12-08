# Running TBD on a new VM

This is the short version. The full walk-through, with every setting explained, is in the
Final Client Deliverables document, section 4.

Everything runs in Docker on one machine: PostgreSQL, the API (worker) and the website, plus an optional
HTTPS front end (Caddy). Commands are for Ubuntu 24.04; any Linux with Docker Engine and the Compose plugin works.

## What you need

- A VM with 2 vCPU, 4 GB RAM, 20 GB disk, `sudo` and SSH.
- Inbound ports: 22 (SSH), 3000 (site without HTTPS, and the Pi gateway), 80 and 443 if HTTPS is on.
- Outbound HTTPS to the internet (Docker Hub, npm, GitHub, Google sign-in, the weather service).
- To bring the old data across: the old database's connection string (on Vercel: `tbd-api` > Storage >
  `DATABASE_URL_UNPOOLED`) and its `INGEST_KEY`.

## Steps

1. **Install Docker and git.** Follow docs.docker.com/engine/install for your Linux, then check
   `sudo docker compose version`.
2. **Get the code.**
   ```bash
   sudo mkdir -p /srv/TBD && sudo chown "$USER" /srv/TBD
   git clone https://github.com/GracePimentel23/MapleSugaring_TBD.git /srv/TBD
   cd /srv/TBD
   ```
3. **Google sign-in.** In Google Cloud Console > APIs & Services > Credentials, on the OAuth client
   (Web application), add the redirect URI `https://<vm-address>/api/auth/google/callback`.
4. **Settings.** `cp deploy/.env.example deploy/.env`, then fill it in. Every line is explained in the
   file. At minimum: `COMPOSE_FILE`, `POSTGRES_PASSWORD` (`openssl rand -hex 24`), `SITE_URL`,
   `REQUIRE_INGEST_KEY=true` and `INGEST_KEY`. For sign-in also set `COMPOSE_PROFILES=https`,
   `SITE_DOMAIN`, `TLS`, `AUTH_PROVIDER=google`, the Google ID and secret, `SESSION_SECRET`
   (`openssl rand -hex 32`), `PUBLIC_URL` and `ADMIN_EMAILS`.
5. **Start it.** The first build takes a few minutes.
   ```bash
   sudo docker compose -f deploy/vm.compose.yml up -d --build
   sudo docker compose -f deploy/vm.compose.yml ps        # wait for "healthy"
   curl http://localhost:3000/api/health                  # {"ok":true,"db":"up"}
   ```
6. **Bring the data across** (skip for an empty install). Keep the single quotes:
   ```bash
   bash deploy/import-db.sh 'postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require'
   ```
   It stops the API, copies the whole database, keeps the copy in `deploy/backups/`, and starts the API again.
7. **Point the Pi at the VM.** In the Pi's `bridge.env`, set `TBD_URL` to `https://<vm-address>/api`
   (real certificate) or `http://<vm-address>:3000/api` (with `TLS=internal` or no HTTPS; the bridge
   refuses self-signed certificates). Keep the same `INGEST_KEY`. Restart the bridge service.
8. **Nightly backups.** Test with `sudo bash deploy/backup.sh`, then add this line with `sudo crontab -e`:
   ```
   0 3 * * * bash /srv/TBD/deploy/backup.sh >> /var/log/tbd-backup.log 2>&1
   ```
   It keeps 14 days in `deploy/backups/`. Copy the newest one off the VM now and then.
9. **Optional: deploy on every pull.** `bash deploy/install-hook.sh`. After that, `git pull` rebuilds what changed.

## Everyday commands

```bash
cd /srv/TBD
bash deploy/update.sh            # rebuild what changed (web, worker or both)
bash deploy/update.sh all        # rebuild everything
sudo docker compose -f deploy/vm.compose.yml logs -f worker      # API logs
sudo docker compose -f deploy/vm.compose.yml exec worker npm run gateway-key -- create GW-NAME
```

Restore a backup (replaces the data in the database now):

```bash
sudo docker compose -f deploy/vm.compose.yml stop worker
gunzip -c deploy/backups/tbd-YYYY-MM-DD.sql.gz | sudo docker compose -f deploy/vm.compose.yml exec -T db psql -q -U tbd -d tbd
sudo docker compose -f deploy/vm.compose.yml start worker
```

Roll back the code with `git checkout <commit>` then `bash deploy/update.sh all`. Database changes are not
undone; restore the backup from before the update if a migration was the problem.

`deploy/preview.compose.yml` is an older localhost-only stack from the team's first shared VM. It is not needed.
