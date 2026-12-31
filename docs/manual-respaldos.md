# Respaldos y restauración

Mismo esquema que el respaldo de pretalx en este servidor: un directorio privado, tres archivos del mismo momento, 14 días, y una copia fuera del host cuando el destino existe.

El respaldo cubre las dos instancias, con directorios distintos para no mezclarlas.

## Qué se guarda

Cada ejecución deja un par y la configuración, con el mismo sello `AAAA-MM-DD_HHMM`:

| Archivo | Contenido |
| --- | --- |
| `certificados_<instancia>_bd_<fecha>.dump` | Postgres, formato custom de `pg_dump -Fc`. Se restaura con `pg_restore`. |
| `certificados_<instancia>_datos_<fecha>.tar` | Bucket del almacenamiento S3 que usa el api (MinIO, Garage u otro): PDF, logos, archivos subidos. Sin comprimir: los PDF ya lo están. |
| `certificados_<instancia>_env_<fecha>.env` | El `.env` de esa instancia. Tiene claves. Modo `600`. |

El par es la base y el tar. Si se restaura una base con el tar de otro día, los PDF no coinciden con los certificados `issued`. Redis no se respalda: la cola del job OSM se vuelve a crear al arrancar.

## Dónde queda

| Instancia | Directorio de la app | Respaldo local | `/ready` |
| --- | --- | --- | --- |
| osm.lat | `/home/certifs/certificados` | `/home/certifs/backups/certificados-osm_lat` | `http://127.0.0.1:8006/ready` |
| AC3 | `/home/certifs/certificados-ac3` | `/home/certifs/backups/certificados-ac3` | `http://127.0.0.1:8007/ready` |

El directorio queda en modo `700`, igual que `/srv/respaldos/pretalx`. El cron es de root, como el de pretalx, para usar la misma sesión de `dbxcli`. Root puede hablar con Docker.

Los respaldos sueltos anteriores (`certificados-osm_lat-*.dump` y `minio-osm_lat-*.tar` en `/home/certifs/backups`) no los borra este script. Esos tar traían delante el listado de `mc`, así que `tar` no los abría; ese prefijo ya se quitó. Dos archivos del 29 de noviembre son de root y siguen en modo `644`. El directorio padre está en `700`, así que el resto de usuarios del servidor no entra.

## Cómo se ejecuta

A mano, desde el servidor:

```bash
/home/certifs/certificados/scripts/respaldo-certificados.sh osm_lat
/home/certifs/certificados/scripts/respaldo-certificados.sh ac3
```

Cron de root, en `/etc/cron.d/respaldo-certificados` (pretalx va a las 3:30 y el respaldo del servidor a las 4:00):

```cron
30 4 * * * root /home/certifs/certificados/scripts/respaldo-certificados.sh osm_lat >> /var/log/respaldo-certificados-osm_lat.log 2>&1
45 4 * * * root /home/certifs/certificados/scripts/respaldo-certificados.sh ac3 >> /var/log/respaldo-certificados-ac3.log 2>&1
```

Antes de publicar una versión, corre el de esa instancia a mano aunque el de la madrugada ya exista. Conserva 14 días, en el disco y en Dropbox.

## Copia a Dropbox

Misma cuenta que pretalx, la de AC3, con el `dbxcli` que ya está en `/usr/local/bin/dbxcli` y la sesión de root (`sudo dbxcli login`). No hace falta otra clave.

| Qué | Dónde en Dropbox |
| --- | --- |
| Los tres archivos del día | `/Respaldos/certificados/osm_lat/diario/` o `.../ac3/diario/` |
| Script, restauración y este manual | `/Respaldos/certificados/herramientas/` |

El `.env` va en esa copia: la carpeta no se comparte. Si la subida falla, los archivos locales ya están escritos y el script se detiene, igual que pretalx. Lo más común es que se venza la autorización: se repite `sudo dbxcli login`.

Comprobar:

```bash
sudo dbxcli ls /Respaldos/certificados/osm_lat/diario
sudo dbxcli ls /Respaldos/certificados/ac3/diario
```

## Restaurar

Para el API y la web para que no escriban a media restauración. Postgres y el almacenamiento siguen en marcha. `FECHA` es el sello del nombre, por ejemplo `2026-12-03_0430`.

```bash
/home/certifs/certificados/scripts/restaurar-certificados.sh osm_lat 2026-12-03_0430 --confirm=RESTAURAR
```

Para AC3, el primer argumento es `ac3`. Sin `--confirm=RESTAURAR` no cambia nada.

El script no sustituye el `.env`. El archivo `certificados_<instancia>_env_<fecha>.env` está en el respaldo por si hay que reconstruir el servidor: compáralo y cópialo a mano sobre el `.env` de la instancia.

`pg_restore` puede salir con código 1 por avisos (objetos que `--clean` no encuentra). El script sigue. Un código mayor detiene la restauración y deja `api` y `web` parados.

Al terminar, `/ready` tiene que responder 200. Abre un `/c/{slug}` que ya estuviera `issued` y descarga el PDF. Si la base volvió y el PDF no, recupera el tar de la misma fecha. No lances otra emisión para rellenar el hueco.

Si el par no está en el disco, el script lo baja de `/Respaldos/certificados/<instancia>/diario/` antes de tocar los contenedores. Hace falta la sesión de root en `dbxcli`.

## Almacenamiento distinto de MinIO (por ejemplo Garage)

Los scripts leen la configuración del almacenamiento de `.env` y, si existen, de `.env.storage` o `.env.garage` (gana el último valor). Así sirven igual con el MinIO del `docker-compose.yml` o con otro servicio S3 declarado en un `docker-compose.override.yml` que agregue ese archivo en `env_file` del api.

El cliente `mc` corre en un contenedor temporal (imagen `MC_IMAGE`, por defecto `bitnamilegacy/minio:latest`) conectado a las mismas redes de Docker que el contenedor api. Por eso el nombre del endpoint (`minio`, `garage`, ...) se resuelve igual que para el api. Las llaves pasan por un archivo temporal `600` y no se imprimen. Con `restaurar-certificados.sh` el api está detenido, pero el contenedor existe y sus redes se leen igual.

El respaldo también copia `.env.storage` o `.env.garage` junto al `.env`.
