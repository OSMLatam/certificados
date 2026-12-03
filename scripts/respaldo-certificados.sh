#!/bin/bash
# Daily backup of one certificados instance: Postgres dump, MinIO bucket, and .env.
# Run as a user in the docker group (on maptimebogota: angoca). See docs/manual-respaldos.md.
set -euo pipefail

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
RCLONE_DEST="${RCLONE_DEST:-dropbox:certificados/${INSTANCIA}}"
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

find "$DESTINO" -type f -mtime +"$DIAS" -delete

if rclone listremotes 2>/dev/null | grep -qx 'dropbox:'; then
  rclone copy "$DESTINO" "$RCLONE_DEST" --include "*_${FECHA}.*"
  echo "Copia Dropbox OK: $RCLONE_DEST"
else
  echo "Aviso: rclone no tiene el remoto dropbox:. El respaldo quedó solo en $DESTINO"
fi

echo "Respaldo certificados ${INSTANCIA} OK: $FECHA"
