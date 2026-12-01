# Manual de operación

*Versión 1 · 30 de noviembre de 2026 · Para quien despliega y mantiene el servidor.*

Este runbook es el de [certificados.osm.lat](https://certificados.osm.lat). Otro operador tiene que poder publicar una versión, respaldar y recuperar la instancia sin adivinar. La especificación sigue en [10 §8.1](./10-diseno-codigo-y-anexos.md#81-migraciones-rollback-y-alertas-ops--decisión-cerrada) y [05](./05-personalizacion-multi-instancia.md). Aquí están los comandos del servidor que está en producción.

Las plantillas, el CSV y el panel están en el [manual del editor](./manual-editor.md). El texto jurídico del aviso lo redacta el operador; este manual solo dice dónde se publica.

**En resumen:**

1. El sitio sale por el túnel de Cloudflare hacia `http://127.0.0.1:8006`.
2. Antes de cada actualización, respalda Postgres y MinIO juntos.
3. Copia el código sin tocar `.env` ni el `docker-compose.yml` del servidor, y reconstruye con `--profile app`.
4. El contenedor aplica las migraciones al arrancar. Si fallan, no queda `/ready`.
5. Para volver atrás no hay `migrate down`: se restaura ese respaldo y el código anterior.

---

## 1. Qué hay en el servidor

Directorio: `/home/certifs/certificados`. Compose de nombre `certificados`, perfil `app`. Los respaldos de mantenimiento van a `/home/certifs/backups`.

```text
Internet → Cloudflare (TLS) → túnel en este host → 127.0.0.1:8006
              → contenedor web (nginx) → estáticos y proxy de /api, /health, /ready
              → contenedor api (NestJS, Chromium, migrate al arrancar)
              → postgres:16  (volumen certificados_postgres_data, sin puerto en el host)
              → minio        (volumen certificados_minio_data, sin puerto en el host)
              → redis:7      (sin volumen; solo la cola del job OSM)
```

| Servicio | Imagen | Cómo se publica |
|----------|--------|-----------------|
| `web` | build `docker/web.Dockerfile` | `127.0.0.1:8006` → 80. El túnel apunta ahí. |
| `api` | build `docker/api.Dockerfile` | Solo en la red de Compose. `TRUST_PROXY=1`. |
| `postgres` | `postgres:16-alpine` | Red interna. |
| `minio` | `bitnamilegacy/minio` | Red interna. El cliente `mc` está en el contenedor. |
| `redis` | `redis:7-alpine` | Red interna. No persiste datos. |

Los puertos 80 y 8000–8005 del host ya los usan otros servicios. 5432 y 9000 no se publican. Postgres, MinIO y la API no se alcanzan desde fuera del servidor.

No hay registro de imágenes. GitHub Actions prueba el código; la producción se **construye en el servidor** (`docker compose build`). `docker compose pull` no actualiza este sitio.

El `docker-compose.yml` del repositorio es el de desarrollo (Postgres en el puerto 5434 del portátil). El del servidor es otro archivo y **no se sustituye** al publicar.

AC3 (`INSTANCE=ac3`, `certificados.ac3.org.co`) usa el mismo código, otra base y otro bucket. Hoy corre en este mismo host, en `/home/certifs/certificados-ac3`, proyecto Compose `certificados-ac3`, y publica solo `127.0.0.1:8007`. El túnel de Cloudflare hacia ese puerto lo configura quien administra el dominio. La sección 16 dice en qué se aparta.

---

## 2. Secretos

Viven en `/home/certifs/certificados/.env`. Ese archivo no está en git. Permisos actuales: `640`, grupo `maptimebogota`. El Compose de producción también tiene datos de Postgres; tampoco va al repositorio.

Al arrancar en `NODE_ENV=production` el API se niega a salir si `SESSION_SECRET` contiene `change-me` o si las claves de MinIO siguen siendo `minioadmin`.

Rotar un secreto es editar `.env` y recrear el API:

```bash
cd /home/certifs/certificados
docker compose --profile app up -d --force-recreate --no-deps api
```

| Secreto | Efecto al rotarlo |
|---------|-------------------|
| `SESSION_SECRET` | Cierra las sesiones del panel. Las de `/me` usan el mismo secreto. |
| `OSM_OAUTH_CLIENT_SECRET` | El login deja de funcionar hasta que coincida con la app registrada en OSM. |
| `STORAGE_SECRET_KEY` | Tiene que coincidir con la contraseña con la que ya arrancó MinIO. Cambiarla en los dos sitios a la vez. |
| `SMTP_PASS`, `TURNSTILE_SECRET_KEY` | Solo el canal que los usa. |

Los colores `SITE_*` son configuración, no un secreto. El texto normal del sitio tiene que contrastar al menos 4,5:1 con el fondo. Si una marca no llega, se corrige en `.env` antes de dar el sitio por publicado.

---

## 3. Variables

La lista completa y comentada es [`.env.example`](../.env.example). En producción importan estos grupos:

| Grupo | Variables | Notas |
|-------|-----------|--------|
| Instancia | `INSTANCE=osm_lat`, `PUBLIC_BASE_URL=https://certificados.osm.lat` | El enlace de los correos sale de `PUBLIC_BASE_URL`. |
| Base y objetos | `DATABASE_URL`, `STORAGE_*` | El API crea el bucket al arrancar si no existe. |
| Panel | `SESSION_SECRET`, `OSM_OAUTH_*`, `SEED_ADMIN_OSM_*` | Sección 4 y 5. |
| Mapper | `OSM_OAUTH_PUBLIC_REDIRECT_URI`, `MAPPER_SESSION_COOKIE_NAME` | No abre el panel. |
| OSM | `OSM_API_BASE_URL`, `OSM_API_USER_AGENT`, `OSM_JOB_CRON`, `REDIS_URL` | Sección 12. |
| Correo | `SMTP_*`, `MAIL_FROM_DEFAULT`, `MAIL_ALLOWED_DOMAINS` | Sección 11. |
| Avisos | `OPS_ALERT_EMAIL`, `OPS_ALERT_INTERVAL_MINUTES`, `OPS_ALERT_PENDING_HOURS` | Sección 10. `SMTP_FROM` es el remitente de ese aviso. |
| Privacidad | `PRIVACY_NOTICE_FILE`, `PRIVACY_CONTACT_EMAIL` | Canal ARCO. No usarlo como buzón de ops. |
| Carga | `TRUST_PROXY=1`, `THROTTLE_*`, `PDF_CONCURRENCY=1` | Sección 13. |
| Turnstile | `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Las dos vacías: los formularios públicos siguen, y el API lo escribe en el log. Las dos con valor: el formulario exige el token. |

---

## 4. OAuth de OpenStreetMap

Una sola aplicación en [openstreetmap.org/oauth2/applications](https://www.openstreetmap.org/oauth2/applications), permiso **solo** `read_prefs` (leer la identidad). Dos URI de redirección, tal cual:

```text
https://certificados.osm.lat/api/v1/admin/auth/osm/callback
https://certificados.osm.lat/api/v1/public/auth/osm/callback
```

La primera entra al panel (`cert_session`). La segunda entra a `/me` (`cert_mapper_session`) y no crea usuarios del panel.

`OSM_OAUTH_CLIENT_ID` y `OSM_OAUTH_CLIENT_SECRET` van al `.env`. El secreto de OSM se muestra una sola vez al registrar la app.

---

## 5. Primer administrador

No hay contraseña local. En el primer login, quien coincida con `SEED_ADMIN_OSM_IDS` o con `SEED_ADMIN_OSM_USERNAMES` queda como administrador. El id numérico no cambia si la persona renombra la cuenta; el nombre tiene que coincidir con el display name actual.

Cualquier otra cuenta puede entrar y ve que no tiene acceso, hasta que un administrador le asigne rol en el panel.

---

## 6. Publicar una versión

Orden cerrado: respaldo pareado → código nuevo → reconstrucción (migrate al arrancar) → `/ready`. El respaldo está en la sección 8. Haz uno extra aunque el diario de hoy ya exista.

Desde la máquina que tiene el repositorio, sin reemplazar secretos ni el Compose del servidor:

```bash
rsync -rl --omit-dir-times --delete \
  --exclude .env --exclude '.env.*' --exclude node_modules/ \
  --exclude dist/ --exclude build/ --exclude coverage/ \
  --exclude .pnpm-store/ --exclude .git/ --exclude .trunk/ \
  --exclude docker-compose.yml --exclude '*.log' \
  ./ usuario@servidor:/home/certifs/certificados/
```

En el servidor, el árbol tiene que seguir siendo legible para el grupo `maptimebogota`. Luego se reconstruye:

```bash
cd /home/certifs/certificados
find . -mindepth 1 -path './.trunk' -prune -o -exec chgrp maptimebogota {} +
find . -mindepth 1 -path './.trunk' -prune -o -exec chmod g+rX {} +
docker compose --profile app up -d --build
```

Al arrancar, `docker/api-entrypoint.sh` ejecuta, en este orden:

1. `prisma migrate deploy`
2. `prisma/seed.ts` (roles, documentos de Colombia y, en osm.lat, las insignias de actividad que aún no existan)
3. el proceso del API

No hay migraciones hacia atrás. Si `migrate deploy` falla, el contenedor no pasa el healthcheck, `web` no toma el relevo y `/ready` no responde 200. Seed de catálogos corre en **cada** arranque; es un upsert. Un país o un rol nuevo se agrega en el YAML de `docs/anexos/seed/`, se publica y se reconstruye. No hace falta un seed a mano aparte.

Comprobación:

```bash
curl -fsS http://127.0.0.1:8006/health
curl -fsS http://127.0.0.1:8006/ready
curl -fsS https://certificados.osm.lat/ready
```

`/health` solo dice que el proceso vive. `/ready` responde 200 cuando Postgres y MinIO están bien, aunque falle un componente opcional. En ese caso el JSON trae `"degraded": true`. Si cae la base o el almacenamiento, responde 503. Cada chequeo tiene 2 segundos y vale `up`, `down` o `not_configured`. El cuerpo solo trae el estado: nunca el host, el usuario ni el texto del error.

| Chequeo | Qué mira | Si falta o cae |
| --- | --- | --- |
| `database`, `storage` | Postgres y MinIO | 503 |
| `redis` | `PING` a la cola | `not_configured` si `REDIS_URL` está vacío; si cae, 200 y degradado |
| `smtp` | conexión y autenticación, sin enviar correo; el resultado se guarda 5 minutos | `not_configured` si no hay SMTP; si cae, degradado |
| `osm_api` | `GET /api/capabilities` en el origen de `OSM_API_BASE_URL`; también 5 minutos | degradado si no responde |
| `osm_job` | una corrida `source: job` en las últimas 26 horas, con `ok` y `failed: 0` | `not_configured` si no es osm.lat o no hay Redis; si no corrió o falló, degradado |
| `turnstile` | que existan las dos claves | `not_configured` o `up`; no llama a Cloudflare |

`/ready` en 200 se ve así (el bloque `software` identifica el producto, no la instancia):

```json
{ "status": "ok", "degraded": false, "checks": { "database": "up", "storage": "up", "redis": "up", "smtp": "up", "osm_api": "up", "osm_job": "up", "turnstile": "not_configured" }, "instance": "osm_lat" }
```

La página pública `/status` muestra el mismo resultado en español, con un texto por componente (en servicio, no disponible, no configurado) y la hora de Bogotá de la revisión. Responde 200 aunque el servicio esté degradado, para que se pueda leer el semáforo.

### status.osm.lat

El sitio [status.osm.lat](https://status.osm.lat) sale del repositorio [OSMLatam/status](https://github.com/OSMLatam/status). No es Upptime. La lista vive en `public/urls.cfg`, una línea `Nombre=https://…` por servicio. El workflow `health-check` pide la URL cada 30 minutos y la da por buena si el código es 200, 202, 301, 302 o 307. No lee el cuerpo, así que no puede ver `"degraded": true`.

`Certificados` sigue apuntando a la portada. Además:

```text
Certificados-listo=https://certificados.osm.lat/ready
Certificados-estado=https://certificados.osm.lat/status
```

`/ready` responde 503 cuando caen la base o el almacenamiento, y ese monitor se pone rojo. Un opcional caído deja el HTTP en 200; el detalle se lee en `/status`.

Logs del arranque: `docker compose --profile app logs --tail 100 api`.

---

## 7. Volver atrás

No se usa `migrate down`. Se restaura el par Postgres + MinIO de **antes** de esa actualización y se reconstruye el código de esa misma versión. Un código nuevo contra una base vieja, o al revés, deja de coincidir el esquema con los PDF.

1. Detén el API para que no escriba durante el restore (sección 9).
2. Restaura el `.dump` y el tar del bucket.
3. Vuelve a dejar en `/home/certifs/certificados` el código de esa versión, sin tocar `.env` ni el Compose.
4. `docker compose --profile app up -d --build`.
5. `/ready` en 200 y un permalink `issued` conocido abre su PDF. Si el PDF falta, el respaldo de MinIO no es el de esa base: no regeneres certificados `issued`.

---

## 8. Respaldos

Cada día, y otra vez antes de publicar. Los dos archivos son un par: el `pg_dump` y el bucket del mismo momento. Retención de al menos 14 días. Copia cifrada **fuera** de este host (otro disco o servidor). El volumen de v1.0 cabe en pocos GB.

En este servidor no hay un cron instalado. Los comandos de abajo son los que hay que programar. Postgres acepta `pg_dump` desde dentro del contenedor. MinIO se lee con `mc`, que ya está en la imagen; las claves salen del entorno del contenedor y no se escriben en el comando.

```bash
cd /home/certifs/certificados
mkdir -p /home/certifs/backups
stamp=$(date -u +%Y%m%dT%H%M%SZ)
bucket=$(sed -n 's/^STORAGE_BUCKET=//p' .env)

docker compose --profile app exec -T postgres \
  pg_dump -U certificados -d certificados -Fc \
  > "/home/certifs/backups/certificados-osm_lat-${stamp}.dump"

docker compose --profile app exec -T minio sh -c \
  "mc alias set local http://127.0.0.1:9000 \"\$MINIO_ROOT_USER\" \"\$MINIO_ROOT_PASSWORD\" >/dev/null \
   && mc mirror --overwrite local/${bucket} /tmp/bucket-export \
   && tar -C /tmp/bucket-export -cf - ." \
  > "/home/certifs/backups/minio-osm_lat-${stamp}.tar"
```

Cifra los dos archivos antes de sacarlos del host y borra el texto plano cuando la copia externa esté verificada:

```bash
gpg --symmetric --cipher-algo AES256 "/home/certifs/backups/certificados-osm_lat-${stamp}.dump"
gpg --symmetric --cipher-algo AES256 "/home/certifs/backups/minio-osm_lat-${stamp}.tar"
```

Para conservar 14 días de pares ya cifrados:

```bash
find /home/certifs/backups -type f -mtime +14 \( -name '*.gpg' -o -name '*.dump' -o -name '*.tar' \) -delete
```

Los volúmenes de Postgres y MinIO tienen que estar en disco cifrado. Confírmalo en el host (`lsblk` / LUKS). La aplicación no cifra columnas: si lo hiciera, la búsqueda dejaría de funcionar.

Redis no se respalda. Si el contenedor se recrea, el job de la noche siguiente se vuelve a programar al arrancar.

---

## 9. Restaurar

Para el API, para que no escriba a media restauración. Postgres y MinIO siguen en marcha.

```bash
cd /home/certifs/certificados
docker compose --profile app stop api web
```

Base (formato custom, el de la sección 8):

```bash
docker compose --profile app exec -T postgres \
  pg_restore --clean --if-exists --no-owner -U certificados -d certificados \
  < /home/certifs/backups/certificados-osm_lat-FECHA.dump
```

Bucket. `FECHA` es el mismo sello que el del `.dump`. El nombre del bucket sale de `STORAGE_BUCKET` en `.env`.

```bash
bucket=$(sed -n 's/^STORAGE_BUCKET=//p' .env)
docker compose --profile app cp /home/certifs/backups/minio-osm_lat-FECHA.tar minio:/tmp/minio.tar
docker compose --profile app exec -T minio sh -c \
  "rm -rf /tmp/restore && mkdir -p /tmp/restore \
   && tar -C /tmp/restore -xf /tmp/minio.tar \
   && mc alias set local http://127.0.0.1:9000 \"\$MINIO_ROOT_USER\" \"\$MINIO_ROOT_PASSWORD\" >/dev/null \
   && mc mirror --overwrite /tmp/restore local/${bucket}"
```

```bash
docker compose --profile app start api
docker compose --profile app start web
curl -fsS http://127.0.0.1:8006/ready
```

Abre un `/c/{slug}` que ya estuviera `issued` y descarga el PDF. Si la base volvió y el objeto no, no lances otra emisión: recupera el tar correcto.

---

## 10. Avisos

No hay Prometheus ni `/metrics`. El API revisa solo, cada `OPS_ALERT_INTERVAL_MINUTES` (60 por defecto).

Escribe en el log `OPS_ALERT` y, si hay `OPS_ALERT_EMAIL`, `SMTP_HOST` y `SMTP_FROM`, manda un correo. El remitente es `SMTP_FROM`, no `MAIL_FROM_DEFAULT`. El destinatario no es `PRIVACY_CONTACT_EMAIL`.

Avisa si pasa alguna de estas cosas:

| Señal | Condición |
|-------|-----------|
| Ready | Postgres o MinIO no responden |
| `failed` | Hay certificados en `failed` |
| Pending atascado | `pending` con intentos de emisión y el último intento más viejo que `OPS_ALERT_PENDING_HOURS` (24) |

No avisa un `pending` que nadie ha abierto (`issue_attempts = 0`): la emisión es perezosa. No repite el mismo aviso antes de 24 horas, salvo que suba el número de `failed` o de atascados. El cuerpo trae conteos y la frase «revisar la ficha del evento / retry-issue». No incluye nombres, documentos ni correos de titulares.

```bash
docker compose --profile app logs api | grep OPS_ALERT
```

---

## 11. Correo

Un SMTP por instancia. Secretos solo en `.env`.

| Uso | Remitente |
|-----|-----------|
| Enlace del certificado y código de `/me` | `MAIL_FROM_DEFAULT`. En osm.lat: `State of the Map Latam <state@osmlatam.org>`. El evento puede poner otro nombre, otra dirección y un Reply-To. |
| Aviso de la sección 10 | `SMTP_FROM` |

`MAIL_ALLOWED_DOMAINS` en osm.lat es `osmlatam.org,osm.lat`. Cada dominio de esa lista necesita SPF, DKIM y DMARC del proveedor **antes** de usarse. Sin eso, el correo cae en spam o lo rechazan. Al enviar, el API vuelve a comprobar el dominio: una dirección guardada que ya no está permitida no sale.

Cada remitente tiene que estar autorizado o verificado en la cuenta del proveedor SMTP: `MAIL_FROM_DEFAULT` y el remitente de cada evento. Si no lo está, el proveedor responde `550` («Account can not send emails from …») y el mensaje no sale. Eso se corrige en el proveedor, no en el código. El panel muestra «El servidor de correo rechazó el envío: revisa que el remitente esté autorizado en el proveedor». El texto del proveedor queda en el log y en `certificate_send_link_failed`, sin host ni dirección.

Sin `SMTP_HOST` o sin un remitente permitido, el botón «Enviar enlace» queda deshabilitado con el texto «Falta configurar el correo de salida».

El reenvío es el mismo botón. Tope: 1 cada 15 minutos por certificado y 50 por hora. La reserva `certificate_send_link` se escribe antes de hablar con el SMTP y se conserva si el envío falla, así que un rechazo también ocupa el tope. El detalle del rechazo queda en `certificate_send_link_failed`. En `/me`, un código cuyo envío falla no se guarda y no cuenta para el límite de 5 por hora. No hay ingesta de rebotes. Si no llega, se mira el registro del proveedor y se corrige el email (`pending`) o se revoca y se da de alta de nuevo (`issued`).

---

## 12. Redis y el job de insignias OSM

Solo osm.lat. Con `REDIS_URL` vacío no hay job nocturno; un editor igual puede pulsar «Evaluar» en el panel.

Con Redis, el cron `OSM_JOB_CRON` (por defecto `0 3 * * *`, 03:00 UTC) evalúa insignias `osm_api` de perfiles con correo vinculado y sin `osm_deleted_at`. La antigüedad, los changesets y las trazas salen de `GET /api/0.6/user/{id}`. Si esa llamada responde **410 Gone**, la cuenta está borrada en OSM: se marca `osm_deleted_at` y el job la deja de evaluar. El perfil, el correo vinculado y las insignias ya emitidas se conservan; la búsqueda pública sigue mostrando esas insignias. No se borran datos personales por el 410. Los días mapeando, el diario, los amigos y las notas se otorgan con el CSV. Un CSV que apunta a una cuenta borrada rechaza esa fila.

La API de OSM no acepta el nombre en `/user/{nombre}`: ese camino es solo el id numérico. El CSV con `osm_username` resuelve el id por las tablas locales o por un changeset, de a una consulta con una pausa corta. Un lote grande tarda. Hace falta el user-agent de `OSM_API_USER_AGENT`.

Redis no tiene volumen. Recrear el contenedor no borra insignias ya emitidas; la programación del cron vuelve al arrancar el API.

---

## 13. PDF, límites y saturación

`PDF_CONCURRENCY=1`. El tamaño previsto es 50–200 certificados por evento en un host compartido. No lo subas sin más RAM: Chromium se come el servidor.

`TRUST_PROXY=1` porque Cloudflare está delante. En 0, el límite de búsqueda contaría a todo el mundo como la misma IP.

Tras `PDF_MAX_ISSUE_ATTEMPTS` (5) el certificado queda `failed` y no vuelve a lanzar Chromium hasta que un editor use «reintentar» en la ficha. Síntoma de saturación: varios `failed` a la vez y Chromium en los logs del API. Se bajan las emisiones, no se sube la concurrencia.

`/file` de un certificado `pending` o `failed` responde 409. No hay botón de «emitir todos» ni ZIP de PDF.

---

## 14. Objetos huérfanos en MinIO

El PDF se escribe en el bucket y **después** se guarda la fila. Si el segundo paso falla, puede quedar un objeto bajo `certs/` sin fila en `stored_files`.

La limpieza es manual. Solo se borra un objeto que cumpla las tres cosas: prefijo `certs/`, sin fila en `stored_files`, y `LastModified` de más de 24 horas. Un PDF `issued` o `revoked` no se toca: el permalink tiene que seguir abriéndolo.

```bash
cd /home/certifs/certificados
docker compose --profile app exec -T postgres \
  psql -U certificados -d certificados -c "COPY (SELECT storage_key FROM stored_files) TO STDOUT" \
  > /tmp/stored-keys.txt

bucket=$(sed -n 's/^STORAGE_BUCKET=//p' .env)
docker compose --profile app exec -T minio sh -c \
  "mc alias set local http://127.0.0.1:9000 \"\$MINIO_ROOT_USER\" \"\$MINIO_ROOT_PASSWORD\" >/dev/null \
   && mc ls --recursive --json local/${bucket}/certs/"
```

Compara las claves. Borra una a una con `mc rm`, nunca el prefijo entero.

---

## 15. Privacidad y ARCO

El aviso público es el archivo `PRIVACY_NOTICE_FILE`. El placeholder del repositorio no sirve en producción: cada instancia publica el suyo. El correo de contacto de esa página es `PRIVACY_CONTACT_EMAIL`.

Quien pide corrección o supresión escribe a ese correo. Hay que verificar la identidad antes de tocar datos. No hay formulario de auto-baja.

| Pedido | Qué hacer |
|--------|-----------|
| Rectificar un `pending` o `failed` | **Editar persona** en la ficha del evento. Cambia nombre, correo o documento. El nombre nuevo se copia a las insignias que siguen `pending`. |
| Rectificar un `issued` | **Reemitir**. Revoca los emitidos, crea certificados `pending` y deja `replaced_by_certificate_id` en el anterior. El PDF viejo no se reescribe. La insignia nueva se publica cuando el reemplazo pasa a `issued`. |
| Suprimir | Un administrador usa **Suprimir datos** en la ficha (o `POST /api/v1/admin/participants/{id}/erase`). El nombre queda «Titular suprimido», el correo `erased-{id}@erased.invalid`, los certificados se revocan con motivo `data_erasure` y `recipient_name` de sus insignias queda vacío. La auditoría de esa persona se enmascara. |

El acceso a `/c/` se guarda en `permalink_access_log` sin IP. No hay un job que lo purgue. Cada tanto, con el API en marcha:

```bash
docker compose --profile app exec -T postgres \
  psql -U certificados -d certificados \
  -c "DELETE FROM permalink_access_log WHERE accessed_at < now() - interval '90 days';"
```

Restaurar un evento oculto (no hay botón en el panel):

```sql
UPDATE events SET deleted_at = NULL, updated_at = now() WHERE id = '<event-uuid>';
```

---

## 16. Instancia AC3

Mismo código, otro directorio, otro `.env`, otra base y otro bucket. `INSTANCE=ac3`. `BADGES_ENABLED=false`: no emite insignias de ningún tipo. `/b/` y `/badges/` responden 404, y `/osm` y `/me` también. No hace falta Redis. En `/status` un trabajo que no está configurado no aparece.

Hoy está en este host:

| | osm.lat | AC3 |
| --- | --- | --- |
| Directorio | `/home/certifs/certificados` | `/home/certifs/certificados-ac3` |
| Proyecto Compose | `certificados` | `certificados-ac3` |
| Origen local | `127.0.0.1:8006` | `127.0.0.1:8007` |
| URL pública | `https://certificados.osm.lat` | `https://certificados.ac3.org.co` |

El servicio `web` de cada proyecto tiene que recibir `INSTANCE` (`osm_lat` o `ac3`). Al arrancar copia `docker/instances/<INSTANCE>/` a `/assets/` (logo y favicons). Las dos instancias usan la misma imagen.

Marca de AC3 en su `.env`:

```text
SITE_NAME=Certificados AC3
SITE_PRIMARY_COLOR=#001487
SITE_ACCENT_COLOR=#FF6B5D
SITE_LOGO_URL=/assets/logo.svg
SITE_FAVICON_URL=/assets/favicon-32.png
SITE_FOOTER_TEXT=Asociación de Cartografía Colaborativa de Colombia - AC3
SITE_ORG_URL=https://www.ac3.org.co
SITE_ABOUT_TEXT=Certificados AC3 es el sistema de la Asociación de Cartografía Colaborativa de Colombia (AC3), capítulo de OpenStreetMap en Colombia, para emitir y verificar los certificados de sus eventos. Cada certificado tiene un enlace público y un folio consecutivo.
PRIVACY_NOTICE_FILE=docs/anexos/privacy-notice.ac3.md
PRIVACY_CONTACT_EMAIL=contacto@ac3.org.co
BADGES_ENABLED=false
```

El túnel de Cloudflare de AC3 envía el dominio a `http://127.0.0.1:8007`. La aplicación OAuth del panel es la de AC3, con la vuelta a `https://certificados.ac3.org.co/api/v1/admin/auth/osm/callback`. El redirect público no se usa.

Razón social, NIT, folio y firmantes se configuran en el panel, en Datos legales. El `.env` no los carga. El respaldo y el restore son los de las secciones 8 y 9, con el nombre `certificados-ac3` y archivos `certificados-ac3-FECHA`, para no mezclarlos con osm.lat.

---

## 17. Cuentas repetidas

Informe de solo lectura. No corrige filas. Lista, por evento, correos o documentos compartidos por personas distintas. Termina con código 0 aunque haya repeticiones. Dentro del contenedor las variables ya están cargadas:

```bash
cd /home/certifs/certificados
docker compose --profile app exec -T -w /app/apps/api api \
  node --import tsx scripts/check-participant-identity.ts
```

Quien opere revisa la lista a mano.

---

## 18. Vaciar los datos de eventos

Comando de mantenimiento, no una migración (una migración correría también en AC3). Borra eventos, sedes, participantes, certificados, plantillas, archivos, aserciones y clases `event_role`, y deja el `audit_log` en una sola fila `data_reset`. Conserva usuarios del panel y sus sesiones, el catálogo de roles, la configuración, el emisor de insignias, los datos legales y `_prisma_migrations`. En AC3 además pone `instance_legal.last_folio` en 0. En osm.lat no toca ese contador.

No se puede deshacer desde la aplicación. Hay que restaurar el `pg_dump` y, si hacen falta los PDF, los objetos listados en el `.txt`. Sin `--instance` igual a `INSTANCE` y sin `--confirm=BORRAR-DATOS-DE-EVENTOS` solo imprime el conteo.

Ensayo:

```bash
cd /home/certifs/certificados
mkdir -p /home/certifs/backups
docker compose --profile app run --rm --no-deps --user 0 \
  -v /home/certifs/backups:/backups \
  -w /app/apps/api \
  api npm run maintenance:reset-event-data -- --backup-dir=/backups --instance=osm_lat
```

El definitivo agrega la confirmación. Antes escribe el `pg_dump` y la lista de claves de MinIO. Si uno de los dos falla, no borra.

```bash
docker compose --profile app run --rm --no-deps --user 0 \
  -v /home/certifs/backups:/backups \
  -w /app/apps/api \
  api npm run maintenance:reset-event-data -- \
  --backup-dir=/backups --instance=osm_lat --confirm=BORRAR-DATOS-DE-EVENTOS
```

Restaurar ese respaldo es el `pg_restore` de la sección 9. Los objetos de MinIO que el comando ya borró no vuelven con el dump: se reponen desde el `.txt` y una copia del bucket.

---

## 19. Qué no está en este manual

- Diseñar plantillas y cargar un CSV: [manual del editor](./manual-editor.md).
- El texto legal definitivo del aviso. El repo solo exige que `/privacy` exista y no mienta sobre el tratamiento.
- Una búsqueda parcial de nombres OSM. El nombre tiene que ser el completo; un prefijo no lista cuentas.
