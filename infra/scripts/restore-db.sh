#!/usr/bin/env bash
set -euo pipefail

# SelectYourClinic — Verified Encrypted PostgreSQL 16 Restore

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <backup.sql.gz.enc> [target_database]" >&2
  exit 1
fi

BACKUP_FILE="$1"
PG_USER="${POSTGRES_ADMIN_USER:-postgres}"
TARGET_DB="${2:-${POSTGRES_DB:-selectyourclinic}}"

if [[ -z "${BACKUP_ENCRYPTION_KEY:-}" ]]; then
  echo "ERROR: BACKUP_ENCRYPTION_KEY is required." >&2
  exit 1
fi

if [[ ! -f "$BACKUP_FILE" ]] || [[ ! -f "${BACKUP_FILE}.sha256" ]]; then
  echo "ERROR: Backup file or .sha256 manifest missing: $BACKUP_FILE" >&2
  exit 1
fi

# Verify SHA-256 integrity before decryption
if command -v sha256sum >/dev/null 2>&1; then
  (cd "$(dirname "$BACKUP_FILE")" && sha256sum -c "$(basename "$BACKUP_FILE").sha256")
else
  (cd "$(dirname "$BACKUP_FILE")" && shasum -a 256 -c "$(basename "$BACKUP_FILE").sha256")
fi

run_psql() {
  if [[ -n "${PG_CONTAINER:-}" ]]; then
    docker exec -i "$PG_CONTAINER" psql -v ON_ERROR_STOP=1 -U "$PG_USER" -d "$TARGET_DB"
  else
    psql -v ON_ERROR_STOP=1 -h "${PGHOST:-localhost}" -p "${PGPORT:-5432}" -U "$PG_USER" -d "$TARGET_DB"
  fi
}

openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_ENCRYPTION_KEY -in "$BACKUP_FILE" \
  | gunzip -c \
  | run_psql >/dev/null

echo "Restore completed cleanly into database: $TARGET_DB"
