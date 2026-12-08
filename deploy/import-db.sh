#!/usr/bin/env bash
# Copy every table from another PostgreSQL database into this VM's database, replacing what is here.
# Used once when moving the system, e.g. from the Neon database behind tbd-api.vercel.app:
#
#   deploy/import-db.sh 'postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require'
#
# (In Vercel: project tbd-api > Settings > Environment Variables > DATABASE_URL_UNPOOLED (the direct one, not the pooled DATABASE_URL), or the Neon console's direct
# connection string.) The API is stopped during the copy, and a copy of the dump is kept in
# deploy/backups/. Run it from the repo folder on the VM.
set -euo pipefail
source_url="${1:?usage: deploy/import-db.sh '<source database url>'}"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose=(sudo docker compose -f "$repo/deploy/vm.compose.yml")
mkdir -p "$repo/deploy/backups"
dump="$repo/deploy/backups/import-$(date +%Y%m%d-%H%M%S).sql"

echo "[import] stopping the API so nothing changes during the copy"
"${compose[@]}" stop worker >/dev/null 2>&1 || true
"${compose[@]}" up -d db
until "${compose[@]}" exec -T db pg_isready -U tbd -d tbd >/dev/null 2>&1; do sleep 2; done

echo "[import] reading the source database (this uses the VM's internet connection)"
"${compose[@]}" exec -T db pg_dump --no-owner --no-privileges --clean --if-exists "$source_url" > "$dump"
echo "[import] saved $(du -h "$dump" | cut -f1) to $dump"

echo "[import] writing it into this VM's database"
"${compose[@]}" exec -T db psql -q -U tbd -d tbd -v ON_ERROR_STOP=1 < "$dump"

echo "[import] starting the API again"
"${compose[@]}" up -d worker
echo "[import] done. Check the site: the buckets and history from the old system should be there."
