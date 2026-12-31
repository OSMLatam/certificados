#!/bin/bash
# Helpers shared by respaldo-certificados.sh and restaurar-certificados.sh.
# Talk to the S3 storage the api really uses (MinIO, Garage or any S3), not only
# to the bundled minio service.
#
# Storage settings are read from .env, then from optional override files
# (.env.storage, .env.garage), in that order; the last value wins. This matches
# a docker-compose.override.yml that lists those files after .env in env_file.
#
# The mc client runs in a throwaway container attached to the same Docker
# networks as the api container, so the endpoint host (minio, garage, ...)
# resolves the same way it does for the api. Credentials go through a 600
# temporary env file and are never printed.

ALMACEN_ARCHIVOS=(.env .env.storage .env.garage)
MC_IMAGE="${MC_IMAGE:-bitnamilegacy/minio:latest}"
MC_BIN="${MC_BIN:-/opt/bitnami/minio-client/bin/mc}"

leer_var() { # name -> last value found in ALMACEN_ARCHIVOS
  local nombre="$1" valor="" f v
  for f in "${ALMACEN_ARCHIVOS[@]}"; do
    [ -f "$f" ] || continue
    v=$(sed -n "s/^${nombre}=//p" "$f" | tail -1)
    [ -n "$v" ] && valor="$v"
  done
  printf '%s' "$valor"
}

cargar_almacen() {
  STORAGE_ENDPOINT=$(leer_var STORAGE_ENDPOINT)
  STORAGE_BUCKET=$(leer_var STORAGE_BUCKET)
  _ak=$(leer_var STORAGE_ACCESS_KEY)
  _sk=$(leer_var STORAGE_SECRET_KEY)
  if [ -z "$STORAGE_ENDPOINT" ] || [ -z "$STORAGE_BUCKET" ] || [ -z "$_ak" ] || [ -z "$_sk" ]; then
    echo "Faltan STORAGE_ENDPOINT, STORAGE_BUCKET o las llaves en ${ALMACEN_ARCHIVOS[*]}" >&2
    return 1
  fi
  _api=$(docker compose --profile app ps -a -q api | head -1)
  if [ -z "$_api" ]; then
    echo "No encuentro el contenedor api del proyecto" >&2
    return 1
  fi
  ALMACEN_REDES=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$_api")
}

# mc_sh 'commands' [extra docker args...]: runs sh -c inside the mc container.
# The alias "almacen" points to the api's storage.
mc_sh() {
  local script="$1"; shift
  local envf red primera c estado
  envf=$(mktemp); chmod 600 "$envf"
  local esquema="${STORAGE_ENDPOINT%%://*}" resto="${STORAGE_ENDPOINT#*://}"
  printf 'MC_HOST_almacen=%s://%s:%s@%s\nMC_CONFIG_DIR=/tmp/mc\n' "$esquema" "$_ak" "$_sk" "${resto%/}" >"$envf"
  primera=${ALMACEN_REDES%% *}
  c=$(docker create --entrypoint sh --network "$primera" --env-file "$envf" "$@" "$MC_IMAGE" -c "$script")
  rm -f "$envf"
  for red in $ALMACEN_REDES; do
    [ "$red" = "$primera" ] || docker network connect "$red" "$c" >/dev/null
  done
  docker start -a "$c"; estado=$?
  docker rm -f "$c" >/dev/null
  return $estado
}
