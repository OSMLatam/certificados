#!/bin/bash
# Daily backup of one certificados instance: Postgres dump, MinIO bucket, and .env.
# Uploads to the same Dropbox account as pretalx, via dbxcli (root's saved login).
# See docs/manual-respaldos.md.
set -euo pipefail
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

INSTANCIA="${1:-}"
case "$INSTANCIA" in
  osm_lat) DIR="/home/certifs/certificados" ;;
  ac3) DIR="/home/certifs/certificados-ac3" ;;
  *)
    echo "Uso: $0 osm_lat|ac3" >&2
    exit 1
    ;;
esac

DESTINO="/home/certifs/backups/certificados-${INSTANCIA}"
DIAS=14
# Same AC3 Dropbox account as pretalx (/Respaldos/pretalx). Empty disables the upload.
DROPBOX="${DROPBOX:-/Respaldos/certificados/${INSTANCIA}}"
HERRAMIENTAS="$(cd "$(dirname "$0")" && pwd)"
FECHA=$(date +%F_%H%M)

cd "$DIR"
mkdir -p "$DESTINO"
chmod 700 "$DESTINO"

bucket=$(sed -n 's/^STORAGE_BUCKET=//p' .env)
if [ -z "$bucket" ]; then
  echo "STORAGE_BUCKET vacío en $DIR/.env" >&2
  exit 1
fi

bd="$DESTINO/certificados_${INSTANCIA}_bd_${FECHA}.dump"
datos="$DESTINO/certificados_${INSTANCIA}_datos_${FECHA}.tar"
cfg="$DESTINO/certificados_${INSTANCIA}_env_${FECHA}.env"

if ! docker compose --profile app exec -T postgres \
  pg_dump -U certificados -d certificados -Fc >"$bd"; then
  rm -f "$bd"
  exit 1
fi

if ! docker compose --profile app exec -T minio sh -c \
  "mc alias set local http://127.0.0.1:9000 \"\$MINIO_ROOT_USER\" \"\$MINIO_ROOT_PASSWORD\" >/dev/null \
   && rm -rf /tmp/bucket-export && mkdir -p /tmp/bucket-export \
   && mc mirror --overwrite local/${bucket} /tmp/bucket-export >/dev/null \
   && tar -C /tmp/bucket-export -cf - ." >"$datos"; then
  rm -f "$datos"
  exit 1
fi

if ! docker compose --profile app exec -T postgres pg_restore -l <"$bd" >/dev/null; then
  rm -f "$bd"
  echo "El volcado de Postgres no se puede leer" >&2
  exit 1
fi
if ! tar -tf "$datos" >/dev/null; then
  rm -f "$datos"
  echo "El tar de MinIO no se puede leer" >&2
  exit 1
fi

cp .env "$cfg"
chmod 600 "$DESTINO"/*

# 4) Dropbox: today's three files, plus the scripts and the manual (overwrite).
if [ -n "$DROPBOX" ]; then
  for carpeta in /Respaldos /Respaldos/certificados "$DROPBOX" "$DROPBOX/diario" /Respaldos/certificados/herramientas; do
    dbxcli mkdir "$carpeta" 2>/dev/null || true
  done
  for f in "$bd" "$datos" "$cfg"; do
    dbxcli put --timeout 60m "$f" "$DROPBOX/diario/$(basename "$f")"
  done
  dbxcli put --if-exists overwrite "$HERRAMIENTAS/respaldo-certificados.sh" "/Respaldos/certificados/herramientas/respaldo-certificados.sh"
  dbxcli put --if-exists overwrite "$HERRAMIENTAS/restaurar-certificados.sh" "/Respaldos/certificados/herramientas/restaurar-certificados.sh"
  manual="$HERRAMIENTAS/../docs/manual-respaldos.md"
  if [ -f "$manual" ]; then
    dbxcli put --if-exists overwrite "$manual" "/Respaldos/certificados/herramientas/manual-respaldos.md"
  fi
fi

# 5) Drop local and Dropbox copies older than $DIAS days.
find "$DESTINO" -type f -name "certificados_${INSTANCIA}_*" -mtime +"$DIAS" -print0 | while IFS= read -r -d '' viejo; do
  if [ -n "$DROPBOX" ]; then
    dbxcli rm "$DROPBOX/diario/$(basename "$viejo")" || echo "Aviso: no se pudo borrar en Dropbox $(basename "$viejo")"
  fi
  rm -f "$viejo"
done

echo "Respaldo certificados ${INSTANCIA} OK: $FECHA"
