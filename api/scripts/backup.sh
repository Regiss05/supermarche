#!/bin/bash
# Sauvegarde PostgreSQL compressée, conserve 14 jours. Cron (tous les jours à 2h) : 0 2 * * * /chemin/api/scripts/backup.sh
# Restauration : gunzip -c fichier.sql.gz | psql NOM_DE_LA_BASE
set -e; cd "$(dirname "$0")/.."; set -a; source .env; set +a
DIR="${BACKUP_DIR:-$HOME/backups/supermarche}"; mkdir -p "$DIR"
pg_dump "$DATABASE_URL" | gzip > "$DIR/supermarche-$(date +%F-%H%M).sql.gz"
find "$DIR" -name 'supermarche-*.sql.gz' -mtime +14 -delete
