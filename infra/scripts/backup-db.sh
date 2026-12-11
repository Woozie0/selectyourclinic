#!/usr/bin/env bash
set -euo pipefail

# SelectYourClinic — Encrypted PostgreSQL 16 Backup (0 EUR, zero vendor lock-in)
# Produces: <OUTPUT_FILE>.sql.gz.enc + <OUTPUT_FILE>.sql.gz.enc.sha256

if [[ -z "${BACKUP_ENCRYPTION_KEY:-}" ]] || [[ ${#BACKUP_ENCRYPTION_KEY} -lt 24 ]]; then
  echo "ERROR: BACKUP_ENCRYPTION_KEY (>= 24 chars) is required." >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-./infra/backups}"
mkdir -p "$BACKUP_DIR"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
PG_DB="${POSTGRES_DB:-selectyourclinic}"
PG_USER="${POSTGRES_ADMIN_USER:-postgres}"
OUT_FILE="${1:-${BACKUP_DIR}/syc-${PG_DB}-${TIMESTAMP}.sql.gz.enc}"

run_pg_dump() {
  if [[ -n "${PG_CONTAINER:-}" ]]; then
    docker exec -i "$PG_CONTAINER" pg_dump -U "$PG_USER" -d "$PG_DB" --no-owner --no-privileges --clean --if-exists
  elif [[ -n "${DATABASE_MIGRATOR_URL:-}" ]]; then
    pg_dump "$DATABASE_MIGRATOR_URL" --no-owner --no-privileges --clean --if-exists
  else
    pg_dump -h "${PGHOST:-localhost}" -p "${PGPORT:-5432}" -U "$PG_USER" -d "$PG_DB" --no-owner --no-privileges --clean --if-exists
  fi
}

TMP_OUT="${OUT_FILE}.tmp"
trap 'rm -f "$TMP_OUT"' EXIT

run_pg_dump \
  | gzip -9 -c \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_ENCRYPTION_KEY -out "$TMP_OUT"

mv "$TMP_OUT" "$OUT_FILE"
chmod 600 "$OUT_FILE"

if command -v sha256sum >/dev/null 2>&1; then
  (cd "$(dirname "$OUT_FILE")" && sha256sum "$(basename "$OUT_FILE")" > "$(basename "$OUT_FILE").sha256")
else
  (cd "$(dirname "$OUT_FILE")" && shasum -a 256 "$(basename "$OUT_FILE")" > "$(basename "$OUT_FILE").sha256")
fi

chmod 600 "${OUT_FILE}.sha256"
echo "Encrypted backup created: $OUT_FILE"
cat "${OUT_FILE}.sha256"
