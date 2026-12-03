#!/usr/bin/env bash
# Nightly backup of Gen's database, media and settings. Restoring is in README.md ("Backups").
# Run from /etc/cron.d/gen-backup. Everything stays on this server, so it covers mistakes and bad
# migrations, not a lost disk: copy the backup folder elsewhere too.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
DEST=${GEN_BACKUP_DIR:-/var/backups/gen}
KEEP_DAYS=${GEN_BACKUP_DAYS:-14}
POSTGRES=${GEN_POSTGRES_CONTAINER:-gen-postgres-1}
MEDIA_VOLUME=${GEN_MEDIA_VOLUME:-gen_media}
STAMP=$(date -u +%Y-%m-%dT%H%MZ)

umask 077 # Your media and API keys: root only.
mkdir -p "$DEST/db" "$DEST/media/current" "$DEST/media/snapshots" "$DEST/settings"
exec 9>"$DEST/.lock"
flock -n 9 || { echo "$STAMP another backup is running"; exit 1; }
echo "$STAMP backup starting"

# Database, in pg_restore's format. Checked by listing it before it counts as a backup.
dump="$DEST/db/$STAMP.dump"
docker exec "$POSTGRES" sh -c 'pg_dump -U "${POSTGRES_USER:-gen}" -d "${POSTGRES_DB:-gen}" -Fc' > "$dump.part"
docker exec -i "$POSTGRES" pg_restore --list < "$dump.part" > /dev/null
mv "$dump.part" "$dump"
echo "database: $(du -h "$dump" | cut -f1) $dump"

# Media: mirror the Docker volume, then keep a hard-linked snapshot, which costs space only for
# files that changed.
media=$(docker volume inspect -f '{{ .Mountpoint }}' "$MEDIA_VOLUME")
rsync -a --delete "$media/" "$DEST/media/current/"
cp -al "$DEST/media/current" "$DEST/media/snapshots/$STAMP"
echo "media: $(du -sh "$DEST/media/current" | cut -f1)"

# Settings: .env holds KEYS_ENCRYPTION_KEY, without which the keys saved on the Keys page can't
# be decrypted after a restore.
cp "$ROOT/.env" "$DEST/settings/$STAMP.env"

# Keep KEEP_DAYS days.
find "$DEST/db" -maxdepth 1 -name '*.dump' -mtime +"$KEEP_DAYS" -delete
find "$DEST/settings" -maxdepth 1 -name '*.env' -mtime +"$KEEP_DAYS" -delete
find "$DEST/media/snapshots" -mindepth 1 -maxdepth 1 -type d -mtime +"$KEEP_DAYS" -exec rm -rf {} +
find "$DEST/db" -maxdepth 1 -name '*.part' -mmin +60 -delete

echo "$(date -u +%Y-%m-%dT%H%MZ) backup done"
