# Manuales — outline (ops y usuario)

**Versión:** 1.0  
**Fecha:** 2026-08-02  
**Estado:** Manual del editor y ayuda `/help` **entregados**. Runbook ops: outline de esta página (SMTP, OAuth, Redis, backups, ARCO) usado en F3; un `docs/ops.md` aparte sigue siendo opcional.

Los emails y datos de participantes suelen llegar desde **otra plataforma de registro**. Eso **no** exime a la instancia de tratar los datos que almacena y publica. v1.0: aviso `/privacy` + ARCO por ops/admin (HU-8.3, HU-8.4). Estos manuales no sustituyen el texto legal que debe redactar el operador (sobre todo AC3 / Ley 1581).

---

## 1. Artefactos previstos

| Documento | Audiencia | Ubicación sugerida | Cuándo |
|-----------|-----------|--------------------|--------|
| **Manual de operación (runbook)** | Quien despliega/mantiene el servidor | `docs/ops.md` (o wiki del operador) | Esqueleto F1; completo **Fase 3** (F3.12) |
| **Manual del editor / admin** | Quien crea eventos y carga gente | [manual-editor.md](./manual-editor.md) | **Entregado (versión 1)**, 25 de noviembre de 2026 |
| **Ayuda pública (corta)** | Titular del certificado | Página `/help` + enlace bajo la búsqueda | Entregada en `/help` |

---

## 2. Manual de operación (runbook)

Objetivo: otro operador pueda desplegar, respaldar y recuperar la instancia sin adivinar.

### 2.1. Contenidos mínimos

1. **Arquitectura del despliegue** — Compose, reverse proxy, DNS, TLS.
2. **Variables de entorno** — referencia a [`.env.example`](../.env.example) en la raíz del repo; secretos (dónde viven, rotación). Colores `SITE_*`: contraste texto ≥ 4,5:1 (HU-1.6).
3. **OAuth OSM** — registrar app, `OSM_OAUTH_*`; en osm.lat F3 registrar **dos** redirect URI (admin + público HU-10.5); scopes solo identidad / `read_prefs`.
4. **Bootstrap admin** — `SEED_ADMIN_OSM_USERNAMES` / `SEED_ADMIN_OSM_IDS`; primer login.
5. **Migraciones y seed** — Antes de cada upgrade: backup BD+MinIO. Luego `prisma migrate deploy` (el API no debe quedar `/ready` si migrate falla). **No** hay down-migration: rollback = restaurar ese backup. Seed YAML de países/roles cuando el runbook de la versión lo pida.
6. **Storage MinIO** — bucket, acceso; **cambiar** `minioadmin` en prod (boot lo rechaza); **put → luego DB**; GC **solo** huérfanos `certs/` (>24 h sin fila `stored_files`). Los PDF `issued`/`revoked` **no** se borran por ese GC.
7. **Backups** — diarios off-host, cifrados, `pg_dump` + MinIO **pareados**; retención ≥ 14 días; extra antes de cada migrate. Volumen v1.0: pocos GB ([01 §5.1](./01-vision-y-alcance.md#51-volumen-y-desempeño--decisión-cerrada)). Disco de Postgres/MinIO cifrado.
8. **Restore** — procedimiento; verificación de que BD y objetos coinciden; no regenerar PDF a ciegas.
9. **Health y alertas** — `/health`, `/ready` tras deploy. Job periódico: correo a `OPS_ALERT_EMAIL` si hay `failed`, pending con reintentos viejos, o `/ready` mal. **No** alertar certificados `pending` que nadie ha abierto. Sin Prometheus. Ver [10 §8.1](./10-diseno-codigo-y-anexos.md#81-migraciones-rollback-y-alertas-ops--decisión-cerrada).
10. **Rate limits / PDF** — `THROTTLE_*`, `TRUST_PROXY` (1 detrás de Caddy), **`PDF_CONCURRENCY=1`** (diseño: 50–200 certs/evento; no subir sin más RAM), `PDF_MAX_ISSUE_ATTEMPTS`; síntomas de saturación y certificados `failed`.
11. **SMTP (F3)** — un solo servidor por instancia: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (solo en `.env`). Remitente de la instancia: `MAIL_FROM_DEFAULT` (en osm.lat, `State of the Map Latam <state@osmlatam.org>`). El evento puede poner `mail_from_name`, `mail_from_address` y `reply_to`; si el remitente del evento está vacío, se usa el de la instancia. Reply-To por defecto es el mismo remitente. Solo se guardan direcciones cuyo dominio está en `MAIL_ALLOWED_DOMAINS` (en osm.lat: `osmlatam.org,osm.lat`). **Cada dominio de esa lista necesita SPF y DKIM del proveedor SMTP antes de usarse**; si no, el correo cae en spam o lo rechazan. Sin `SMTP_HOST` o sin un remitente permitido, el botón «Enviar enlace» queda deshabilitado con el texto «Falta configurar el correo de salida». El enlace `/c/` es `send-link` (reenviar = el mismo botón; 1 cada 15 min por certificado, 50 por hora). Cada envío deja `audit_log` `certificate_send_link` con el remitente usado. **No** hay ingesta de rebotes: si el correo no llega, mirar el log del proveedor y corregir el email (`pending`) o revocar+alta (`issued`). El digest `OPS_ALERT_EMAIL` sigue usando `SMTP_FROM` y el mismo servidor.
12. **Redis / BullMQ (F3)** — solo osm.lat. `REDIS_URL` vacío: no hay job nocturno; un editor igual puede pulsar «Evaluar». Con Redis, el cron `OSM_JOB_CRON` (default `0 3 * * *`, 03:00 UTC) evalúa insignias `osm_api` solo para perfiles con correo vinculado. `mapping_days`, diarios, amigos y notas no salen de la API de usuario: se otorgan con el CSV.
13. **Upgrade** — backup → `docker compose pull && up -d` (migrate al arrancar) → `/ready`. Si hay que volver atrás: restore del backup, no `migrate down`.
14. **Instancia AC3** — diferencias (`INSTANCE=ac3`, legal, sin `osm_activity`). Aviso `/privacy` con texto **real** (no placeholder) antes de cargar titulares.
15. **HU-10.5 /me (osm.lat)** — OAuth mapper, vínculo email, que no es acceso al panel admin.
16. **ARCO / habeas data** — `PRIVACY_CONTACT_EMAIL`; verificar identidad del solicitante; rectificación = revoke+alta o edición `pending`; supresión = `POST …/participants/{id}/erase` (solo admin). Purgar `permalink_access_log` > 90 días.
17. **Aviso de privacidad** — archivo `PRIVACY_NOTICE_FILE` (placeholder en [anexos/privacy-notice.placeholder.md](./anexos/privacy-notice.placeholder.md)); sustituir por instancia.
18. **Identidades repetidas** — informe de solo lectura. No corrige filas. Lista, por evento, los correos o documentos compartidos por personas distintas (datos cargados antes de unificar la identidad). Sale con código 0 aunque haya repeticiones.

```bash
cd apps/api && node --import tsx --env-file=../../.env scripts/check-participant-identity.ts
```

En el servidor, con el entorno del contenedor ya cargado, el mismo comando desde `apps/api`. Quien opere revisa la lista a mano.

19. **Vaciar los datos de eventos (una sola vez)** — comando de mantenimiento, **no** una migración de Prisma (una migración correría también en AC3). Borra eventos, sedes, participantes, certificados, plantillas, archivos, aserciones y clases `event_role`, y deja el `audit_log` en una sola fila `data_reset`. Conserva usuarios del panel y sus sesiones, el catálogo de roles, la configuración, el emisor de insignias, los datos legales y `_prisma_migrations`. En AC3 además pone `instance_legal.last_folio` en 0; en osm.lat no toca ese contador.

    **Riesgo:** no se puede deshacer desde la aplicación. Hay que restaurar el `pg_dump` (y, si hacen falta los PDF, los objetos listados en el `.txt`). Sin `--instance` igual a `INSTANCE` y sin `--confirm=BORRAR-DATOS-DE-EVENTOS` solo imprime el conteo.

    El ensayo, en el servidor, con el código ya desplegado:

    ```bash
    cd /home/certifs/certificados
    mkdir -p /home/certifs/backups
    docker compose --profile app run --rm --no-deps --user 0 \
      -v /home/certifs/backups:/backups \
      -w /app/apps/api \
      api npm run maintenance:reset-event-data -- --backup-dir=/backups --instance=osm_lat
    ```

    El definitivo agrega la confirmación. Antes escribe `pg_dump` y la lista de claves de MinIO en `/home/certifs/backups`. Si uno de los dos falla, no borra.

    ```bash
    docker compose --profile app run --rm --no-deps --user 0 \
      -v /home/certifs/backups:/backups \
      -w /app/apps/api \
      api npm run maintenance:reset-event-data -- \
      --backup-dir=/backups --instance=osm_lat --confirm=BORRAR-DATOS-DE-EVENTOS
    ```

    **Restaurar** el respaldo (formato custom de `pg_dump`) sobre la base de esa instancia, con la API detenida para que no escriba en medio:

    ```bash
    docker compose --profile app stop api
    docker compose --profile app exec -T postgres pg_restore --clean --if-exists --no-owner -U certificados -d certificados < /home/certifs/backups/certificados-osm_lat-FECHA.dump
    docker compose --profile app start api
    ```

    El shell del anfitrión le pasa el archivo a `pg_restore` por la entrada estándar; Postgres no tiene puerto en el anfitrión. El comando deja el `.dump` y el `.txt` legibles para quien entra a `/home/certifs`. Los objetos de MinIO que ya se borraron no vuelven con el `pg_dump`: si todavía hacen falta los PDF, se reponen desde una copia del bucket.

20. **Turnstile (F3)** — `TURNSTILE_SITE_KEY` y `TURNSTILE_SECRET_KEY` en el `.env`, nunca en el repositorio. Si las dos están vacías, la búsqueda, la búsqueda de insignias OSM y el código de `/me` funcionan sin el widget, y el API lo avisa en el log al arrancar. Si las dos tienen valor, el formulario público exige el token.

21. **OAuth público (HU-10.5)** — el mismo client de OSM, con un segundo redirect: `OSM_OAUTH_PUBLIC_REDIRECT_URI` → `https://certificados.osm.lat/api/v1/public/auth/osm/callback`. La cookie es `cert_mapper_session`. No crea usuarios del panel. `/me` lista certificados del correo vinculado e insignias de actividad del `osm_id`.

### 2.2. Fuera de este runbook

- Diseño de plantillas y carga CSV → manual del editor.
- Redacción jurídica definitiva del aviso (abogado/operador); el repo solo exige que la página exista y no mienta sobre el tratamiento.

---

## 3. Manual del editor / admin

**Entregado (versión 1):** [manual del editor](./manual-editor.md), con las capturas en `docs/manual-editor/img/`.

Objetivo: organizar un evento piloto sin leer toda la especificación.

### 3.1. Contenidos mínimos

1. **Roles** — qué puede editor vs admin (RBAC).
2. **Login** — “Iniciar sesión con OSM”; pantalla sin acceso.
3. **Crear evento** — `draft` / `active`; evento `generated` se crea en `draft` y **no** se activa sin plantilla default; qué pasa al desactivar (`active`→`draft`: sale de búsqueda, permalinks vivos).
4. **Sedes** — 0 / 1 / N; inferencia; sede = texto en certificado, no identidad.
5. **Plantilla visual** — fondo, capas, preview; A4 @ 150 DPI; fuentes abiertas. El lienzo **no** es totalmente accesible con teclado (HU-1.6); la paleta sí.
6. **Participantes** — alta individual; CSV atómico (todo o nada) + incremental; plantilla descargable. El correo puede ir vacío si la fila trae país, tipo y número. Sin correo ni documento, el lote no se importa. Un mismo correo con cédulas distintas tampoco.
7. **Pregenerados** — 1:1 y sheet+ZIP; CSV↔ZIP 1:1 (falta/sobrante tumba el lote); rol ∈ `allowed_roles`; mismas reglas atómicas.
8. **Multi-rol** — una fila/certificado por rol.
9. **Permalinks** — cómo compartir `/c/{slug}`; emisión lazy; **no** hay ZIP de PDFs ni “emitir todos”; si hace falta papel el día del evento, imprimir **pregenerados** fuera y luego subirlos. Verificación = sitio oficial + SHA-256 del archivo (no “firma digital” de la rúbrica); `/file` pending/failed → 409. **F3:** botón enviar/reenviar enlace (tope 15 min). Si no llega el correo: no hay magia de rebotes; copiar el permalink o corregir el email.
10. **Búsqueda pública** — qué ve el titular (sin listar por evento).
11. **Revocación del certificado** — botón en la ficha del evento. El diálogo avisa que no se puede deshacer y pide un motivo opcional. **Corrección de emitidos = revocar + alta nueva** (no editar PDF). En `pending`/`failed` también se puede corregir o usar `retry-issue`. La revocación del badge queda para la fase 2.
12. **Emisión fallida (F1)** — listado en ficha del evento; umbral `PDF_MAX_ISSUE_ATTEMPTS`; no relanzar Chromium en `failed`.
13. **Legal AC3 (F2)** — pantalla admin; capas `legal.*` y `legal.signer.{n}.*` (hasta 8 slots); folio global; pie legal = ciudad + `issued_at` (≠ fecha del evento) + disclaimer de participación (editable; snapshot).
14. **Badges OSM (F3, osm.lat)** — BadgeClass, import awardees, job (visión de editor).
15. **Soft-delete** — ocultar evento vs revocar credencial. **Restore** (solo ops):

```sql
UPDATE events SET deleted_at = NULL, updated_at = now() WHERE id = '<event-uuid>';
```

Sin pantalla ni API de restore en v1.0.
16. **Datos del titular** — ARCO: el titular escribe a `PRIVACY_CONTACT_EMAIL`; el **admin** ejecuta HU-8.4. No hay botón de auto-baja. Rectificar emitido = revocar + alta nueva.
17. **Audit log (solo admin)** — `/admin/audit`: quién cambió roles, importó CSV/ZIP, reintentó emisión o revocó un certificado. Las horas se muestran en hora de Bogotá. En F2 también erase y PATCH legal. El editor no lo ve.

### 3.2. No incluir

- Texto de consentimiento **de la otra plataforma** de registro (sí enlazar `/privacy` de esta instancia).
- Detalle de clientes/queries por métrica OSM (ops / desarrollo; ver [06 §5.1](./06-open-badges.md)).

---

## 4. Ayuda pública (titular)

Entregada en `/help`, con enlace en el pie y bajo el formulario de búsqueda.

Texto corto en la UI (no un PDF largo):

1. Cómo buscar (email o documento); el formulario se puede usar con teclado.
2. Qué es el permalink y que se puede compartir. La validez se comprueba **en este sitio** (mirar el dominio), de **uno en uno**. En un certificado emitido aparece el **SHA-256** del archivo para contrastar la descarga. La rúbrica del PDF no es firma digital.
3. Si aparece “revocado” / “no encontrado”.
4. (osm.lat) Cómo ver badges OSM por `osm_id` (F3).
5. Enlace discreto al crédito de software / `/about`.
6. Enlace a `/privacy` (tratamiento de datos) y cómo pedir corrección o supresión (correo, no auto-baja).

---

## 5. Relación con la especificación

| Tema | Spec canónica | Manual |
|------|---------------|--------|
| Reglas de negocio | 01–08 | Resume / “cómo hacerlo en la UI” |
| Fases y tests | 09 | No duplicar |
| ENV, módulos, seguridad | 10 | Ops cita 10 + `.env.example` |
| Consentimiento registro del evento | Otra plataforma | El aviso `/privacy` de **esta** instancia sí aplica |

---

## 6. Referencias

- [Plan de implementación — F3.12](./09-plan-de-implementacion.md)
- [Multi-instancia — backups](./05-personalizacion-multi-instancia.md)
- [Diseño de código — ENV](./10-diseno-codigo-y-anexos.md)
- [Estados — draft/active](./07-estados-y-ciclo-de-vida.md)
