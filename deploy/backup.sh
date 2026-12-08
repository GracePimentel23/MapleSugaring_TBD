#!/usr/bin/env bash
# Saves the VM's database to deploy/backups/tbd-YYYY-MM-DD.sql.gz and keeps the last 14.
# Run nightly from root's crontab (sudo crontab -e), e.g. at 3 AM:
#   0 3 * * * /srv/TBD/deploy/backup.sh >> /var/log/tbd-backup.log 2>&1
#
# Restore one (replaces what is in the database now):
#   gunzip -c deploy/backups/tbd-2027-02-14.sql.gz | sudo docker compose -f deploy/vm.compose.yml exec -T db psql -q -U tbd -d tbd
# Copy the backups somewhere off the VM too (another server or a shared drive) now and then.
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
keep="${KEEP_BACKUPS:-14}"
mkdir -p "$repo/deploy/backups"
file="$repo/deploy/backups/tbd-$(date +%F).sql.gz"
docker compose -f "$repo/deploy/vm.compose.yml" exec -T db pg_dump --no-owner --clean --if-exists -U tbd -d tbd | gzip > "$file"
echo "[backup] $(date) saved $file ($(du -h "$file" | cut -f1))"
ls -1t "$repo"/deploy/backups/tbd-*.sql.gz | tail -n +"$((keep + 1))" | xargs -r rm --
