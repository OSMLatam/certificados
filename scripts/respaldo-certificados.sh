#!/bin/bash
# Daily backup of one certificados instance: Postgres dump, storage bucket (MinIO, Garage or other S3), and .env files.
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

# shellcheck source=lib-almacen.sh
. "$HERRAMIENTAS/lib-almacen.sh"
cargar_almacen || exit 1
bucket="$STORAGE_BUCKET"

bd="$DESTINO/certificados_${INSTANCIA}_bd_${FECHA}.dump"
datos="$DESTINO/certificados_${INSTANCIA}_datos_${FECHA}.tar"
cfg="$DESTINO/certificados_${INSTANCIA}_env_${FECHA}.env"

if ! docker compose --profile app exec -T postgres \
  pg_dump -U certificados -d certificados -Fc >"$bd"; then
  rm -f "$bd"
  exit 1
fi

# Bucket export from the storage the api uses (MinIO, Garage or other S3).
if ! mc_sh "mkdir -p /tmp/x && $MC_BIN mirror -q almacen/${bucket} /tmp/x >/dev/null && tar -C /tmp/x -cf - ." >"$datos"; then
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
  echo "El tar del almacenamiento no se puede leer" >&2
  exit 1
fi

cp .env "$cfg"
for extra in .env.storage .env.garage; do
  [ -f "$extra" ] && cp "$extra" "${cfg%.env}${extra#.env}.env"
done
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
