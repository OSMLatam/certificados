#!/bin/bash
# Restore one certificados instance from a paired backup made by respaldo-certificados.sh.
# If the pair is not on disk, download it from the AC3 Dropbox (/Respaldos/certificados).
# Stops api and web, restores Postgres and the MinIO bucket, then starts them again.
# Does not replace .env. See docs/manual-respaldos.md.
set -euo pipefail
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

INSTANCIA="${1:-}"
FECHA="${2:-}"
CONFIRMA="${3:-}"

case "$INSTANCIA" in
  osm_lat)
    DIR="/home/certifs/certificados"
    READY="http://127.0.0.1:8006/ready"
    ;;
  ac3)
    DIR="/home/certifs/certificados-ac3"
    READY="http://127.0.0.1:8007/ready"
    ;;
  *)
    echo "Uso: $0 osm_lat|ac3 FECHA --confirm=RESTAURAR" >&2
    echo "FECHA es el sello del archivo, por ejemplo 2026-12-03_0430" >&2
    exit 1
    ;;
esac

if [ "$CONFIRMA" != "--confirm=RESTAURAR" ]; then
  echo "Falta --confirm=RESTAURAR. No se cambió nada." >&2
  exit 1
fi

DESTINO="/home/certifs/backups/certificados-${INSTANCIA}"
DROPBOX="/Respaldos/certificados/${INSTANCIA}"
bd="$DESTINO/certificados_${INSTANCIA}_bd_${FECHA}.dump"
datos="$DESTINO/certificados_${INSTANCIA}_datos_${FECHA}.tar"

mkdir -p "$DESTINO"
chmod 700 "$DESTINO"
if [ ! -f "$bd" ]; then
  dbxcli get "$DROPBOX/diario/$(basename "$bd")" "$bd"
fi
if [ ! -f "$datos" ]; then
  dbxcli get "$DROPBOX/diario/$(basename "$datos")" "$datos"
fi
chmod 600 "$bd" "$datos" 2>/dev/null || true

if [ ! -f "$bd" ] || [ ! -f "$datos" ]; then
  echo "No está el par de $FECHA en $DESTINO ni en $DROPBOX/diario" >&2
  exit 1
fi

cd "$DIR"
bucket=$(sed -n 's/^STORAGE_BUCKET=//p' .env)
if [ -z "$bucket" ]; then
  echo "STORAGE_BUCKET vacío en $DIR/.env" >&2
  exit 1
fi

docker compose --profile app stop api web

# pg_restore exits 1 on warnings (for example, dropping objects that do not exist yet).
set +e
docker compose --profile app exec -T postgres \
  pg_restore --clean --if-exists --no-owner -U certificados -d certificados <"$bd"
estado=$?
set -e
if [ "$estado" -gt 1 ]; then
  echo "pg_restore falló con código $estado. api y web siguen detenidos." >&2
  exit "$estado"
fi

docker compose --profile app cp "$datos" minio:/tmp/minio.tar
docker compose --profile app exec -T minio sh -c \
  "rm -rf /tmp/restore && mkdir -p /tmp/restore \
   && tar -C /tmp/restore -xf /tmp/minio.tar \
   && mc alias set local http://127.0.0.1:9000 \"\$MINIO_ROOT_USER\" \"\$MINIO_ROOT_PASSWORD\" >/dev/null \
   && mc mirror --overwrite /tmp/restore local/${bucket} \
   && rm -rf /tmp/restore /tmp/minio.tar"

docker compose --profile app start api
docker compose --profile app start web
curl -fsS "$READY"
echo
echo "Restauración ${INSTANCIA} ${FECHA} aplicada. Abre un certificado issued conocido y descarga el PDF."
