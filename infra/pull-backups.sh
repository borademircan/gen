#!/usr/bin/env bash
# Copies the server's nightly backups (/var/backups/gen, see infra/backup.sh) to this computer,
# so a lost server doesn't take its backups with it. Mirrors the server: the same 14 days.
# Run daily by launchd (see README.md, "Backups"). The copy includes .env, so it stays private.
set -euo pipefail

HOST=${GEN_BACKUP_HOST:-AgentBox}
DEST=${GEN_BACKUP_LOCAL_DIR:-$HOME/gen-backups}
STAMP=$(date -u +%Y-%m-%dT%H%MZ)

umask 077
mkdir -p "$DEST"
chmod 700 "$DEST"
echo "$STAMP pull starting from $HOST"

# -H keeps the media snapshots' hard links, so each night costs only the files that changed.
rsync -aH --delete --timeout=600 -e "ssh -o BatchMode=yes -o ConnectTimeout=20" \
  "$HOST:/var/backups/gen/" "$DEST/"

latest=$(ls -1 "$DEST/db" | grep '\.dump$' | sort | tail -1)
echo "$(date -u +%Y-%m-%dT%H%MZ) pull done: newest database backup $latest, $(du -sh "$DEST" | cut -f1) in total"
