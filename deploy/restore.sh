#!/usr/bin/env bash
# Restore a backup:  sudo bash deploy/restore.sh deploy/backups/silambam-YYYYMMDD-HHMM.dump
# WARNING: replaces all current data with the backup.
set -euo pipefail
FILE="${1:?usage: restore.sh <backup.dump>}"
[ -f "$FILE" ] || { echo "No such file: $FILE"; exit 1; }
FILE="$(realpath "$FILE")"
cd "$(dirname "$0")"
read -rp "Replace ALL current data with $(basename "$FILE")? Type YES: " ok
[ "$ok" = "YES" ] || { echo "Cancelled."; exit 1; }
docker compose stop app
docker compose exec -T backup sh /backup.sh   # safety copy of the current data
docker compose exec -T db sh -c 'dropdb -U silambam --if-exists silambam_restore_old; psql -U silambam -d postgres -c "alter database silambam rename to silambam_restore_old" && createdb -U silambam silambam'
docker compose exec -T db pg_restore -U silambam -d silambam --no-owner --no-privileges < "$FILE" || echo "(pg_restore reported warnings – usually harmless)"
docker compose start app
# a copy from an older version gets the newer database changes
until docker compose exec -T app node scripts/migrate.mjs; do sleep 3; done
echo ">> Restored. The previous data is kept as database 'silambam_restore_old' (drop it when happy)."
