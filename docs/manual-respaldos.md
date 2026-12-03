# Respaldos y restauración

Mismo esquema que el respaldo de pretalx en este servidor: un directorio privado, tres archivos del mismo momento, 14 días, y una copia fuera del host cuando el destino existe.

Los despliegues de código de esta serie se publicaron solo en osm.lat (`/home/certifs/certificados`). AC3 (`/home/certifs/certificados-ac3`) no se tocó. El respaldo sí cubre las dos instancias, con directorios distintos para no mezclarlas.

## Qué se guarda

Cada ejecución deja un par y la configuración, con el mismo sello `AAAA-MM-DD_HHMM`:

| Archivo | Contenido |
| --- | --- |
| `certificados_<instancia>_bd_<fecha>.dump` | Postgres, formato custom de `pg_dump -Fc`. Se restaura con `pg_restore`. |
| `certificados_<instancia>_datos_<fecha>.tar` | Bucket de MinIO (PDF, logos, archivos subidos). Sin comprimir: los PDF ya lo están. |
| `certificados_<instancia>_env_<fecha>.env` | El `.env` de esa instancia. Tiene claves. Modo `600`. |

El par es la base y el tar. Si se restaura una base con el tar de otro día, los PDF no coinciden con los certificados `issued`. Redis no se respalda: la cola del job OSM se vuelve a crear al arrancar.

## Dónde queda

| Instancia | Directorio de la app | Respaldo local | `/ready` |
| --- | --- | --- | --- |
| osm.lat | `/home/certifs/certificados` | `/home/certifs/backups/certificados-osm_lat` | `http://127.0.0.1:8006/ready` |
| AC3 | `/home/certifs/certificados-ac3` | `/home/certifs/backups/certificados-ac3` | `http://127.0.0.1:8007/ready` |

El directorio queda en modo `700`, igual que `/srv/respaldos/pretalx`. Pretalx corre como root porque su Postgres es el del sistema. Certificados corre como `angoca` porque la base y MinIO están en Docker y ese usuario está en el grupo `docker`. No hace falta sudo.

Los respaldos sueltos anteriores (`certificados-osm_lat-*.dump` y `minio-osm_lat-*.tar` en `/home/certifs/backups`) no los borra este script. Esos tar traían delante el listado de `mc`, así que `tar` no los abría; ese prefijo ya se quitó. Dos archivos del 29 de noviembre son de root y siguen en modo `644`. El directorio padre está en `700`, así que el resto de usuarios del servidor no entra.

## Cómo se ejecuta

A mano, desde el servidor:

```bash
/home/certifs/certificados/scripts/respaldo-certificados.sh osm_lat
/home/certifs/certificados/scripts/respaldo-certificados.sh ac3
```

Cron de `angoca` (pretalx va a las 3:30 y el respaldo del servidor a las 4:00):

```cron
30 4 * * * /home/certifs/certificados/scripts/respaldo-certificados.sh osm_lat >> /home/angoca/respaldo-certificados-osm_lat.log 2>&1
45 4 * * * /home/certifs/certificados/scripts/respaldo-certificados.sh ac3 >> /home/angoca/respaldo-certificados-ac3.log 2>&1
```

Antes de publicar una versión, corre el de esa instancia a mano aunque el de la madrugada ya exista. Conserva 14 días (`find -mtime +14`).

## Copia a Dropbox

En el servidor, `rclone` tiene el remoto `drive:` (Google Drive). No tiene `dropbox:`, y `dbxcli` no tiene sesión. El rsync de pretalx hacia un servidor externo sigue comentado. Hasta que exista el remoto, el script avisa y deja el respaldo solo en el disco.

Una vez, en el servidor, con una cuenta de Dropbox:

```bash
rclone config
```

Crea un remoto llamado exactamente `dropbox` (tipo Dropbox). En un servidor sin navegador, `rclone` muestra una URL: ábrela en otra máquina, autoriza, y pega el código que devuelve. Comprueba:

```bash
rclone listremotes
rclone lsd dropbox:certificados
```

A partir de la siguiente ejecución el script copia solo los tres archivos de esa fecha a `dropbox:certificados/osm_lat` o `dropbox:certificados/ac3`. El `.env` va en esa copia: la carpeta de Dropbox equivale a un directorio de root. No la compartas.

Si la subida falla, los archivos locales ya están escritos y el script termina con error para que el log lo muestre.

## Restaurar

Para el API y la web para que no escriban a media restauración. Postgres y MinIO siguen en marcha. `FECHA` es el sello del nombre, por ejemplo `2026-12-03_0430`.

```bash
/home/certifs/certificados/scripts/restaurar-certificados.sh osm_lat 2026-12-03_0430 --confirm=RESTAURAR
```

Para AC3, el primer argumento es `ac3`. Sin `--confirm=RESTAURAR` no cambia nada.

El script no sustituye el `.env`. El archivo `certificados_<instancia>_env_<fecha>.env` está en el respaldo por si hay que reconstruir el servidor: compáralo y cópialo a mano sobre el `.env` de la instancia.

`pg_restore` puede salir con código 1 por avisos (objetos que `--clean` no encuentra). El script sigue. Un código mayor detiene la restauración y deja `api` y `web` parados.

Al terminar, `/ready` tiene que responder 200. Abre un `/c/{slug}` que ya estuviera `issued` y descarga el PDF. Si la base volvió y el PDF no, recupera el tar de la misma fecha. No lances otra emisión para rellenar el hueco.

Para traer un par desde Dropbox antes de restaurar:

```bash
rclone copy dropbox:certificados/osm_lat /home/certifs/backups/certificados-osm_lat \
  --include '*_2026-12-03_0430.*'
chmod 700 /home/certifs/backups/certificados-osm_lat
chmod 600 /home/certifs/backups/certificados-osm_lat/*
```
