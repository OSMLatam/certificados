# Modelo de datos

**Versión:** 1.0  
**Fecha:** 2026-06-06  

Esquema conceptual agnóstico de motor (PostgreSQL recomendado).

---

## 1. Principios

1. **Un certificado = un permalink = una persona + un rol + una actividad** en un evento. La actividad es el título de la charla, del taller o del comité. Si no hay actividad, queda un certificado por persona y rol.
2. **Mismo rol con actividades distintas** → varias filas en `certificates` para el mismo `participant` + `event`. Sin actividad, un rol sigue siendo un certificado.
3. **Dos modos:** `generated` (plantilla) | `pregenerated` (archivo subido).
4. **Identificación** extensible por país vía configuración, no ENUM rígido global.
5. **Instancias aisladas:** cada despliegue tiene su propia BD; no hay `instance_id` en tablas.

---

## 2. Diagrama entidad-relación

```
country_identity_config
roles

events 1──N venues
events 1──N participants
events 1──N certificate_templates
events 1──N badge_classes (event_role)

participants 1──N certificates
certificates 1──0..1 badge_assertions (event_role; FK en assertion)
certificates N──1 stored_files (PDF/imagen servido)
certificate_templates N──1 stored_files (fondo)

badge_classes 1──N badge_assertions
badge_classes 1──N badge_import_batches
osm_profiles 1──N badge_assertions (osm_activity)
osm_profiles 1──N mapper_sessions
osm_profiles 1──N osm_email_link_codes

badge_issuers (1 por instancia, singleton lógico)
instance_legal (0..1 — AC3)
instance_legal 1──N instance_legal_signers (AC3; máx. 8 slots)
certificates → /c/{slug}
badge_assertions → /b/{slug}

admin_users, admin_sessions, audit_log, permalink_access_log
```

---

## 3. Catálogo de identificación por país

### 3.1. `country_identity_config`

Define tipos de documento válidos por código ISO de país.

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID/PK | |
| country_code | CHAR(2) | ISO 3166-1 alpha-2 (`CO`, `MX`, `AR`…) |
| doc_type_code | VARCHAR(10) | `CC`, `CE`, `TI`, `DNI`, `PASSPORT`… |
| doc_type_label | VARCHAR(100) | Etiqueta UI: "Cédula de ciudadanía" |
| normalize | VARCHAR(10) | Estrategia de `doc_number`: `digits` \| `alnum` \| `raw`. **NOT NULL.** Ver §3.2. |
| validation_regex | VARCHAR(255) | NULL = no hay regex (solo el resultado de normalizar no vacío) |
| display_order | INT | Orden en selectores |

**Constraints:** UNIQUE `(country_code, doc_type_code)`. Seed inválido (p. ej. `normalize` ausente o distinto de los tres valores) → **falla el seed**, no hay default silencioso a `digits`.

**Colombia (seed inicial):**

| country_code | doc_type_code | doc_type_label | normalize |
|--------------|---------------|----------------|-----------|
| CO | CC | Cédula de ciudadanía | `digits` |
| CO | CE | Cédula de extranjería | `digits` |
| CO | TI | Tarjeta de identidad | `digits` |

Otros países (o un `PASSPORT` alfanumérico en CO) se añaden por **YAML + seed + redeploy**, no por `if (country === 'CO')` en código. Anexo: [`anexos/seed/country-identity-co.yaml`](./anexos/seed/country-identity-co.yaml).

### 3.2. Normalización de `doc_number` (decisión cerrada)

Misma función al **guardar** (alta, CSV, pregenerados) y al **buscar**. Vive en `packages/shared` (`normalize.ts`) y recibe la estrategia de la fila `(country_code, doc_type_code)`, **nunca** el código de país como rama.

1. `trim`.
2. Según `normalize`:
   - **`digits`:** quitar espacios, puntos, comas y guiones; dejar **solo dígitos** (`0-9`).
   - **`alnum`:** quitar espacios, puntos, comas y guiones; dejar `[A-Za-z0-9]`; persistir en **mayúsculas** (pasaporte, CURP, etc.).
   - **`raw`:** solo `trim` (conserva puntuación interna y mayúsculas/minúsculas). Escape hatch; preferir `digits`/`alnum` en LATAM.
3. Si el valor queda vacío → error de validación (antes del regex).
4. Aplicar `validation_regex` **sobre el valor ya normalizado** (si no es NULL).
5. Persistir solo la forma normalizada. El token `document` del PDF puede formatearse para mostrar; la BD guarda lo normalizado.

Tipo de documento ausente del catálogo para ese país → **400** (no adivinar estrategia).

```text
entrada "12.345.678-9" + digits  → "123456789"
entrada "ab-12 34"     + alnum   → "AB1234"
entrada "  AB-12  "    + raw     → "AB-12"
```

---

## 4. Núcleo del dominio

### 4.1. `events`

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| name | VARCHAR(255) | Nombre del evento |
| year | INT | Año (filtro público) |
| start_date | DATE | Fecha principal |
| end_date | DATE | NULL si un solo día |
| country_code | CHAR(2) | País del evento (reglas ID) |
| allowed_roles | JSONB | Array de códigos de rol habilitados |
| status | ENUM | `draft`, `active` |
| pregenerated_only | BOOLEAN | Solo certificados pregenerados (sin plantilla dinámica) |
| default_template_id | UUID FK | NULL al crear; se setea al guardar la primera plantilla (o al marcar default) |
| created_by | UUID FK | `admin_users.id` del creador (soft-delete) |
| deleted_at | TIMESTAMPTZ | NULL = visible; soft-delete |
| badge_image_storage_key | VARCHAR(500) | NULL. Imagen compartida por las clases `event_role` del evento. La de la clase gana. |
| created_at | TIMESTAMPTZ | |
| updated_at | TIMESTAMPTZ | |

**Orden de creación:** el evento nace **sin** `default_template_id` (nullable). Tras crear la primera `certificate_template` del evento, el sistema la asigna como default si aún es NULL. Evita FK circular evento↔plantilla en el insert inicial.

**Activar (`draft` → `active`) — precondición (cerrada):** si `pregenerated_only = false`, exige `default_template_id IS NOT NULL`; si no, **400**. Un `POST` que cree el evento ya `active` con `pregenerated_only=false` también es **400** (aún no hay plantilla). Detalle: [07 §2](./07-estados-y-ciclo-de-vida.md).

**Regla UX:** si `venues` count = 1, la sede se infiere en consulta pública.  
**Soft-delete:** excluir de listados admin y de **búsqueda pública** si `deleted_at` no es NULL. Los permalinks `/c/{slug}` y `/b/{slug}` **siguen resolviendo**. **Restore (v1.0):** solo SQL — `UPDATE events SET deleted_at = NULL, updated_at = now() WHERE id = '<uuid>';` (sin API/UI). Ver [11](./11-manuales-ops-y-usuario.md).

---

### 4.2. `venues` (sedes)

Opcional. Metadato de **contexto** (ciudad, virtual, fecha local) para PDF y admin — **no** identifica al certificado.

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| event_id | UUID FK | |
| name | VARCHAR(255) | Ej. Virtual, Bogotá |
| code | VARCHAR(20) | Código interno corto |
| event_date | DATE | NULL = usa fecha del evento |
| created_at | TIMESTAMPTZ | |

**Para qué sirve:** eventos multi-hub o presencial/virtual; texto `venue_name` en plantilla; fecha opcional por sede. **No** entra en UNIQUE del certificado (`participant` + `role` basta).

---

### 4.3. `participants`

Persona en el contexto de un evento (datos de contacto/identidad).

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| event_id | UUID FK | |
| venue_id | UUID FK | NULL si no aplica; **metadato**; en alta/CSV el valor canónico del certificado va en `certificates.venue_id` |

| full_name | VARCHAR(255) | Obligatorio (sale en el certificado) |
| email | VARCHAR(255) | NULL si la persona solo tiene documento; si viene, almacenar **normalizado** (`trim` + `lower`) |
| country_code | CHAR(2) | País del documento (obligatorio en AC3) |
| doc_type_code | VARCHAR(10) | Obligatorio en AC3; opcional en osm.lat |
| doc_number | VARCHAR(100) | Obligatorio en AC3; opcional en osm.lat; almacenar **normalizado** (ver abajo) |
| activity_title | TEXT | Charla/taller (opcional); si el certificado define override, gana el de `certificates` |
| erased_at | TIMESTAMPTZ | NULL; set al `erase` ARCO (HU-8.4) |
| erased_by | UUID FK | NULL; `admin_users.id` |
| created_at | TIMESTAMPTZ | |

**Reglas por instancia:**

- **osm.lat:** `full_name` obligatorio, y **al menos uno** de correo válido o documento completo (país + tipo + número).
- **AC3:** lo anterior, y el documento sigue siendo obligatorio.

**Identidad y unicidad (cerrado):**

- Cada participante necesita un correo válido, un documento completo, o los dos. Si no tiene ninguno, el alta y el CSV responden «Falta el correo o el documento: se necesita al menos uno». Un correo presente pero mal formado sigue siendo error.
- Un correo identifica a **un** participante del evento. **UNIQUE** `(event_id, email)` cuando el correo no es NULL. Dos filas sin correo **no** chocan entre sí: en PostgreSQL los NULL del índice no son iguales. El correo se compara sin espacios y en minúsculas.
- El documento (país + tipo + número normalizado) identifica a la misma persona **aunque ya tenga correo**. El índice parcial `WHERE email IS NULL` sigue existiendo y no cubre a quien ya tiene correo: la aplicación rechaza un documento repetido al importar. Los duplicados ya guardados no se corrigen solos; el script de solo lectura del runbook los lista.
- Si el correo de la fila es de una persona y el documento de otra, la fila se rechaza. No se crea una segunda persona ni se cambia el nombre.
- El nombre se compara sin tildes, en minúsculas y con espacios colapsados. Si coincide con la persona ya guardada, el nombre escrito no se reescribe. Si no coincide, la fila se rechaza.
- Se puede completar el dato que faltaba (correo o documento) cuando el nombre coincide y ese dato no es de otra persona. Eso escribe `participant_update` con los campos, sin los valores.
- En un mismo CSV, el mismo correo con documentos distintos **no se importa**. El informe dice «El correo x@y aparece en N personas distintas; quien lo busque verá todos sus certificados». El mismo correo o el mismo documento con nombres distintos dentro del archivo usa «El mismo correo aparece con nombres distintos» o «El mismo documento aparece con nombres distintos».
- Varios roles de la misma persona = **varias filas CSV / varios certificados**, mismo correo o mismo documento (no otro participante).
- Documento (cuando existe): validar formato vía `country_identity_config` **después** de normalizar. Si llega el mismo correo con documento distinto al ya guardado → **rechazar** (conflicto de datos).
- Búsqueda pública: sin cambios, por correo o por documento. Quien no tiene correo solo se encuentra por documento. **Excluir** `erased_at IS NOT NULL`. El email original queda libre (el UNIQUE usa el email anonimizado).
- **Supresión ARCO:** [HU-8.4](./02-historias-de-usuario.md#hu-84--supresión-y-rectificación-arco-ops).
- **Normalización de `doc_number`:** ver [§3.2](#32-normalización-de-doc_number-decisión-cerrada). La estrategia sale de `country_identity_config.normalize` (`digits` \| `alnum` \| `raw`), no de un `if` por país.
- **País en búsqueda por documento:** siempre obligatorio en el formulario cuando se busca por documento (forma parte del índice `(event_id, country_code, doc_type_code, doc_number)`). En AC3 el país también es obligatorio en el alta. En osm.lat, si solo se busca por email, el país no aplica.

> **Nota:** los **roles** no van aquí; van en `certificates`. La **sede** no forma parte de la clave del certificado: una persona es asistente/ponente/… del **evento**; si hubo varias sedes, se elige una sede “de contexto” (o ninguna) para el texto del PDF.

---

### 4.4. `roles` (catálogo — tabla BD)

Catálogo de roles de participación en eventos. Seed desde [`anexos/seed/roles.yaml`](./anexos/seed/roles.yaml).

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| code | VARCHAR(50) UNIQUE | `asistente`, `ponente`, … |
| label | VARCHAR(100) | Etiqueta UI en español |
| display_order | INT | Orden en selectores |
| is_active | BOOLEAN | Default true |

Valores iniciales:

| code | label (es) |
|------|------------|
| asistente | Asistente |
| ponente | Ponente / Conferencista |
| tallerista | Tallerista |
| voluntario | Voluntario |
| organizador | Organizador |

`events.allowed_roles` (JSONB) referencia códigos de esta tabla habilitados por evento.

---

### 4.5. `certificate_templates`

Diseño visual para certificados generados.

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| event_id | UUID FK | |
| role_code | VARCHAR(50) | **NULL** = plantilla **default** del evento; no NULL = override de ese rol |
| name | VARCHAR(255) | Nombre interno |
| background_file_id | UUID FK | → `stored_files` (imagen de fondo en MinIO) |
| layout | JSONB | Capas: posición, fuente, campo (tokens canónicos § abajo / [04 §5](./04-flujos-funcionales.md)) |
| created_at | TIMESTAMPTZ | |
| updated_at | TIMESTAMPTZ | |

**Decisión cerrada — default y unicidad:**

- **Un** mecanismo de default: `role_code IS NULL` = plantilla default.
- `events.default_template_id` **apunta** a esa fila (se setea al crear la primera plantilla del evento si aún es NULL, o al marcar otra como default).
- `UNIQUE (event_id, role_code)` — como máximo una default (`NULL`) y una plantilla por rol. (En PostgreSQL usar índice único parcial / `NULL`s distintos según convención Prisma: preferir coacción `role_code` vacío vs NULL documentada en schema, o unique `(event_id, coalesce(role_code,''))`.)
- Resolución al **crear** certificado `pending` modo `generated`: si existe plantilla con `role_code` = rol del certificado → esa; si no → la default (`role_code` NULL). Se persiste en `certificates.template_id` en ese momento. **Si no hay override ni default → rechazar el alta** (400; en CSV atómico falla el lote). No se crea un `pending` que no pueda emitir.
- Cambios posteriores al layout/default **no** alteran `template_id` de certificados `pending`/`issued` ya creados; nuevas altas sí usan la resolución actual.

**`layout` (generado por editor visual, no editado a mano):**

- **Página:** A4 (210×297 mm). Orientación del producto en v1.0: **apaisada** (landscape) fija en el editor; `layout.canvas.orientation` queda en el JSON por compatibilidad futura.
- **Resolución de render:** **150 DPI** → canvas de referencia **1754×1240 px** (A4 landscape).
- **Tipografías:** solo fuentes **abiertas** (SIL OFL / Apache / equivalentes), p. ej. familias tipo Google Fonts (**Noto Sans**, Source Sans 3, …). Embebidas o self-hosted en el HTML de Puppeteer y en el preview del editor; no depender de fuentes instaladas en el cliente.

```json
{
  "canvas": { "width": 1754, "height": 1240, "unit": "px", "paper": "A4", "dpi": 150, "orientation": "landscape" },
  "layers": [
    {
      "field": "full_name",
      "x": 877, "y": 420,
      "fontFamily": "Noto Sans Bold",
      "fontSize": 48,
      "align": "center",
      "color": "#1a1a1a"
    },
    {
      "field": "role_label",
      "x": 877, "y": 520,
      "fontSize": 28,
      "align": "center"
    },
    {
      "field": "permalink_qr",
      "x": 120, "y": 1100,
      "size": 120
    },
    {
      "field": "legal.nit",
      "x": 877, "y": 1065,
      "fontSize": 10,
      "align": "center"
    }
  ]
}
```

Capas `legal.*` solo en plantillas AC3; valores desde config de instancia. Detalle: [08-datos-legales-ac3-plantilla.md](./08-datos-legales-ac3-plantilla.md).

**Paquete exportable (`schemaVersion: 1`).** `GET …/templates/{id}/export` entrega un ZIP con `layout.json` y, si hay fondo, `background.png` o `background.jpg`. El JSON es el `layout` más `meta`:

```json
{
  "meta": {
    "schemaVersion": 1,
    "exportedAt": "2026-11-24T12:00:00.000Z",
    "instance": "osm_lat",
    "sourceEventName": "Nombre del evento",
    "roleCode": null
  }
}
```

`roleCode` es `null` en la plantilla general. El archivo no lleva datos de participantes ni los valores legales: las capas `legal.*` viajan solo como referencia. La importación exige esta versión, el canvas fijo de arriba y los tokens canónicos (`document`, `certificate_slug`, no alias). Rechaza propiedades desconocidas, URL y rutas. Límites del QR y de la letra: 40–400 px y 8–200 pt, los mismos del editor.

---

### 4.6. `certificates` (entidad central)

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| slug | VARCHAR(16) | Permalink; valor generado = **nanoid 12** chars `[A-Za-z0-9_-]` (columna con margen) |
| participant_id | UUID FK | |
| event_id | UUID FK | |
| venue_id | UUID FK | NULL; sede de contexto del certificado (canónica para render) |
| role_code | VARCHAR(50) | Rol de este certificado |
| mode | ENUM | `generated`, `pregenerated` |
| template_id | UUID FK | NULL si pregenerado; en `generated` se fija al crear `pending` (ver §4.5) |
| stored_file_id | UUID FK | Archivo servido: pregenerado subido o PDF generado (inmutable tras `issued`) |
| activity_title | TEXT | Título de este certificado (charla, taller o comité). NULL si no tiene. El token de la plantilla usa este valor y, si es NULL, `participants.activity_title`. |
| activity_key | TEXT NOT NULL | `activity_title` sin tildes, en minúsculas y con espacios colapsados. Cadena vacía si no hay título. |
| status | ENUM | `pending`, `issued`, `failed`, `revoked` |
| issue_attempts | INT | Default 0; intentos de render en `generated`. Ver [07 §3.1](./07-estados-y-ciclo-de-vida.md). |
| last_issue_error | TEXT | NULL; código corto del último fallo (`PDF_TIMEOUT`, …). |
| last_issue_attempt_at | TIMESTAMPTZ | NULL |
| issued_at | TIMESTAMPTZ | Primera emisión / activación. En AC3 alimenta el token `legal.issue_date` (pie legal; ≠ `event_date`). |
| folio | INT | NULL; **solo AC3**. Consecutivo **global de la instancia** (no se reinicia por evento ni por año). Se **reserva** al primer intento de `transitionToIssued` (antes del render). osm.lat: siempre NULL. Ver [08 §2.4](./08-datos-legales-ac3-plantilla.md). |
| revoked_at | TIMESTAMPTZ | NULL |
| revoke_reason | TEXT | NULL. `data_erasure` saca el certificado de la búsqueda pública. |
| replaced_by_certificate_id | UUID FK NULL | Lo escribe **Reemitir**: el certificado revocado apunta al reemplazo `pending`. La búsqueda pública lo muestra como «Reemplazado por». |
| legal_snapshot | JSONB | NULL; copia de `instance_legal` (incl. `issue_city`, `disclaimer`) + firmantes + `folio` + `issued_at` al pasar a `issued` (solo AC3; **ambos** modos). En `generated` también se incrusta en el PDF. |
| created_at | TIMESTAMPTZ | |
| updated_at | TIMESTAMPTZ | |

**Constraints:**

- UNIQUE `(participant_id, role_code, activity_key)` — **parcial:** solo filas con `status <> 'revoked'`. Incluye `pending`, `issued` y **`failed`**. La misma persona y el mismo rol pueden tener varios certificados si `activity_key` cambia. Sin actividad (`activity_key` vacío) sigue habiendo uno. Tras revocar se puede emitir un certificado nuevo (nuevo slug) para la misma combinación.
- UNIQUE `slug`. **Alta:** generar nanoid 12; si hay unique_violation, reintentar hasta **5** veces; si se agota → 500 `SLUG_COLLISION` (no slug secuencial ni elegido por el usuario). Los slugs `revoked` **siguen** ocupando el UNIQUE (el permalink revocado no se recicla). Mismo criterio para `badge_assertions.slug`.
- UNIQUE `folio` **parcial** `WHERE folio IS NOT NULL`. Un `revoked` **conserva** el folio (no se reutiliza; queda hueco en la serie). `pending`/`failed` son NULL **hasta** el primer intento de `transitionToIssued` (AC3); a partir de ahí el folio queda reservado en esa fila.
- `role_code` **debe** ∈ `events.allowed_roles` **y** existir en el catálogo `roles` (`is_active`). Si no → **400** (alta) o error de fila (CSV atómico). No hay CHECK en BD (`allowed_roles` es JSONB); la regla es de aplicación + tests.

**Sede (decisión cerrada):** al alta individual o CSV, `venue_code` → se escribe en **`certificates.venue_id`** (y, si se desea consistencia, también en `participants.venue_id`). Token `venue_name`: leer `certificates.venue_id` → si NULL, fallback `participants.venue_id` → si NULL, vacío.

**Enlace al badge (Fase 2):** la relación canónica es `badge_assertions.certificate_id` → este certificado. **No** hay `badge_assertion_id` en `certificates` (evita FK circular). Consulta: assertion donde `certificate_id = certificates.id`.

**Permalink:**

```
https://certificados.osm.lat/c/{slug}
https://certificados.ac3.org.co/c/{slug}
```

**`legal_snapshot`:** al pasar a `issued` en instancia AC3 (**`generated` y `pregenerated`**), se persisten los valores vigentes de `instance_legal` (incl. `issue_city`, `disclaimer`), la lista de **firmantes**, el `folio` reservado y `issued_at`. En `generated` además se incrustan en el PDF. En `pregenerated` el archivo subido no se toca; el snapshot alimenta `/c/` y verify. osm.lat: NULL. Ver [08-datos-legales-ac3-plantilla.md](./08-datos-legales-ac3-plantilla.md).

---

### 4.7. `stored_files`

Archivos binarios (pregenerados o renders cacheados).

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| storage_key | VARCHAR(500) | |
| mime_type | VARCHAR(100) | `image/png`, `application/pdf` |
| byte_size | BIGINT | |
| checksum_sha256 | CHAR(64) | Integridad del objeto servido; clave de idempotencia del put ([10 §4.2.2](./10-diseno-codigo-y-anexos.md)). **Público** en `/c/`, metadata y verify si el certificado está `issued` ([10 §10.2](./10-diseno-codigo-y-anexos.md#102-modelo-de-autenticidad-decisión-cerrada)). |
| uploaded_by | UUID FK admin | |
| created_at | TIMESTAMPTZ | |

---

## 5. Administración y auditoría

### 5.1. `admin_users`

Usuarios del panel autenticados vía **OAuth OpenStreetMap**. Identidad canónica: `osm_id` (sin contraseñas locales). Distinto de `osm_profiles` (badges Fase 3); posible vínculo futuro por el mismo `osm_id`.

| Columna | Tipo | Notas |
|---------|------|--------|
| id | UUID PK | |
| osm_id | BIGINT UNIQUE NOT NULL | ID numérico OSM |
| osm_username | VARCHAR(255) NOT NULL | Nombre actual (se actualiza en cada login) |
| role | `admin` \| `editor` \| NULL | NULL = autenticado sin permiso de panel |
| is_active | BOOLEAN | `false` ⇒ sin acceso aunque tenga rol |
| last_login_at | TIMESTAMPTZ | |
| created_at | TIMESTAMPTZ | |

**Bootstrap:** al primer OAuth, si `osm_username` está en `SEED_ADMIN_OSM_USERNAMES` o `osm_id` en `SEED_ADMIN_OSM_IDS`, se asigna `role=admin`.

### 5.2. `audit_log`

Registro persistente de **acciones sensibles** del panel ([HU-7.5](./02-historias-de-usuario.md#hu-75--audit-log-de-acciones-sensibles) Must). Distinto de `permalink_access_log` (consultas públicas a `/c/`).

| Columna | Tipo | Notas |
|---------|------|--------|
| id | UUID PK | |
| admin_user_id | UUID FK NULL | NULL solo en jobs F3 (`metadata.source=job`). Acciones de panel: NOT NULL. No borrar `admin_users` (desactivar). |
| action | VARCHAR(50) NOT NULL | Catálogo cerrado (§5.2.1). Ampliar = migración + esta tabla. |
| entity_type | VARCHAR(50) NOT NULL | Recurso (`admin_user`, `event`, `certificate`, `participant`, `badge_assertion`, `instance_legal`, `badge_class`). |
| entity_id | UUID NOT NULL | |
| ip_address | INET NULL | IP del **admin** (panel, tras `TRUST_PROXY`). No es la del titular. No aplica `LOG_REDACT_IP` de permalinks. |
| metadata | JSONB NOT NULL | Default `{}`. Sin nombre, correo ni documento completos, sin contraseñas y sin CSV crudo. Correo enmascarado `a**@dominio`; documento `***` y los últimos 4. `erase` reescribe la metadata de esa persona y de sus certificados. |
| created_at | TIMESTAMPTZ NOT NULL | |

**Índices:** `(created_at DESC)`, `(action, created_at DESC)`, `(entity_type, entity_id)`.

**Escritura:** misma transacción que el efecto. Fallo al insertar → 500 y rollback del cambio.

**Retención:** sin purga automática en v1.0. Conservación = backups de BD.

**Lectura:** solo rol `admin`. `GET /api/v1/admin/audit-log` paginado (`page`, `pageSize`; filtros opcionales `action`, `from`, `to`). Editor → 403.

#### 5.2.1. Catálogo de `action` (cerrado)

No hay fila por cada PATCH de título de evento ni por alta individual de participante. Sí hay `participant_update` cuando un alta o una importación completa el correo o el documento que faltaba.

**Fase 1**

| `action` | Cuándo | `entity_type` | `metadata` (mínimo) |
|----------|--------|---------------|---------------------|
| `user_role_change` | PATCH `role` de `admin_users` | `admin_user` | `old_role`, `new_role` |
| `user_activation_change` | PATCH `is_active` | `admin_user` | `old_active`, `new_active` |
| `event_status_change` | PATCH `status` del evento | `event` | `old_status`, `new_status` |
| `event_soft_delete` | Soft-delete del evento | `event` | |
| `participant_csv_import` | CSV participantes **aceptado** | `event` | `row_count`, `filename` (basename) |
| `participant_update` | Se completa un dato que faltaba, o **Editar persona** cambia nombre, correo o documento | `participant` | `fields`. Correo y documento, si se anotan, van enmascarados (`a**@dominio`, `***1234`). El nombre solo figura como campo. |
| `participant_search` | `GET …/participants/search` | `admin_user` | `q`, `eventId`, `roleCode`, `status`, `includeWithdrawn`, `resultCount`. No guarda las filas. `entity_id` es quien buscó. |
| `pregenerated_import` | Import sheet+ZIP **aceptado** | `event` | `row_count`, `filename` |
| `certificate_retry_issue` | `POST …/retry-issue` | `certificate` | `previous_attempts` |
| `template_export` | Exportación ZIP de una plantilla | `certificate_template` | `filename` |
| `template_import` | Importación o copia de una plantilla aceptada | `certificate_template` | `filename` o `sourceTemplateId` |
| `certificate_revoke` | `POST …/certificates/{id}/revoke` | `certificate` | `revoke_reason` (si hay) |

Lote CSV/ZIP rechazado (0 escrituras de negocio) **no** genera fila. Bootstrap del primer OAuth (seed ENV) **no** escribe `user_role_change`.

**Fase 2**

| `action` | Cuándo | `entity_type` | `metadata` (mínimo) |
|----------|--------|---------------|---------------------|
| `badge_revoke` | `POST …/badges/{id}/revoke` | `badge_assertion` | `revoke_reason` |
| `badge_image_set` | Se sube la imagen de la instancia, del evento o de una clase | `badge_issuer`, `event` o `badge_class` | `scope` (`instancia`, `evento` o `clase`), `storageKey` |
| `badge_image_clear` | Se quita esa imagen y vuelve el nivel anterior | el mismo `entity_type` | `scope` |
| `participant_erase` | `POST …/participants/{id}/erase` | `participant` | `certificate_ids` (UUIDs) |
| `instance_legal_patch` | PATCH `/admin/instance/legal` | `instance_legal` | keys cambiadas (no bytes de firma) |

**Fase 3**

| `action` | Cuándo | `entity_type` | `metadata` |
|----------|--------|---------------|------------|
| `badge_awardees_import` | CSV awardees **aceptado** | `badge_class` | `row_count`, `filename` |
| `osm_job_run` | Job OSM termina (éxito o fallo) | `badge_class` | `source=job`, `ok`, conteos |
| `certificate_send_link` | `POST …/send-link` aceptado por el SMTP | `certificate` | `from`, `replyTo`. Solo estas filas cuentan para el tope. |
| `certificate_send_link_failed` | El transporte SMTP rechazó el envío | `certificate` | `from`, `replyTo`, `error` (texto corto, sin clave ni usuario SMTP). No cuenta para el tope. |
| `contact_consent_change` | Se acepta o se retira el permiso de contacto | `contact_consent` | `accepted`, `source` (`me` o `csv`), `textVersion`, `email` enmascarado (primera letra y dominio). Nunca el correo completo. |
| `contact_consent_export` | Un admin descarga quienes aceptaron | `contact_consent` | `count`. Sin correos. |

### 5.3. `permalink_access_log`

Consultas a permalinks de **certificado** `/c/` (privacidad: no columna IP; si en el futuro se añade, respetar `LOG_REDACT_IP`). **v1.0:** no registra accesos a `/b/`.

**Retención (decisión cerrada):** purgar filas con `accessed_at` anterior a **90 días** (`PERMALINK_ACCESS_LOG_RETENTION_DAYS`, default 90). Job u ops documentada (cron). Tras `participant_erase`, borrar ya las filas de esos certificados. No es prueba de autenticidad; no se conserva “por si acaso”. **Sin agregación** a conteos en v1.0 (el dashboard HU-7.2 puede contar filas vivas o omitir histórico).

**Índices:** `(accessed_at)` para el purge; `(certificate_id)` para erase y ficha. Conteos admin de certificados: `certificates(event_id, status)` (§11) — no este log.

| Columna | Tipo |
|---------|------|
| id | UUID PK |
| certificate_id | UUID FK |
| accessed_at | TIMESTAMPTZ |
| referer | VARCHAR(500) |
| user_agent | TEXT |

### 5.4. `admin_sessions` (Fase 1)

Store de sesión admin en **PostgreSQL** (F1/F2 sin Redis). Cookie `cert_session` = id opaco; el servidor valida contra esta tabla.

| Columna | Tipo | Notas |
|---------|------|--------|
| id | VARCHAR(64) PK | Id de sesión (aleatorio) |
| admin_user_id | UUID FK | |
| data | JSONB | Payload mínimo (p. ej. role snapshot opcional) |
| expires_at | TIMESTAMPTZ | Alineado con `SESSION_MAX_AGE_MS` |
| created_at | TIMESTAMPTZ | |

Logout / expiración → borrar fila. Reinicio de API no pierde sesiones.

---

## 6. Open Badges (núcleo del proyecto)

Ver detalle en [06-open-badges.md](./06-open-badges.md).

**Implementación:** tablas de esta sección en **Fase 2** (`badge_*`) y **Fase 3** (`osm_profiles`). Fase 1 no las crea.

### 6.1. `badge_issuers`

Un registro por instancia (o derivado de config ENV).

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| name | VARCHAR(255) | Nombre público del emisor |
| url | VARCHAR(255) | URL instancia |
| description | TEXT | |
| image_storage_key | VARCHAR(500) | Imagen de la instancia. Si es NULL, se usa `SITE_LOGO_URL` y, si tampoco hay, `/badges/default.svg` |
| public_key | TEXT | NULL en v1.0. Reservada para **Open Badges 3.0** `proof` ([06 §1.1](./06-open-badges.md#11-camino-a-open-badges-30)). No usar para otro esquema. |
| created_at | TIMESTAMPTZ | |

### 6.2. `badge_classes`

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| code | VARCHAR(100) UNIQUE | Estable; p. ej. `osm-changesets-100` o `{event_slug}-{role_code}`. **Inmutable** tras crear (renombrar evento no lo cambia). |
| type | ENUM | `event_role`, `osm_activity` |
| name | VARCHAR(255) | Título del logro (sí se actualiza al renombrar evento/rol label) |
| description | TEXT | |
| criteria_narrative | TEXT | Texto humano del criterio |
| criteria_rule | JSONB | NULL; regla evaluable por jobs OSM |
| external_source | ENUM | `manual_import`, `osm_api`, `certificate_sync`, `custom` |
| image_storage_key | VARCHAR(500) | Imagen de esta clase. Si es NULL, se usa la del evento, luego la de la instancia |
| event_id | UUID FK | NULL; obligatorio si `event_role` |
| role_code | VARCHAR(50) | NULL; obligatorio si `event_role` |
| is_active | BOOLEAN | |
| created_at | TIMESTAMPTZ | |

**Constraints `event_role`:**

- `UNIQUE (event_id, role_code)` — una clase por rol por evento (upsert al guardar `allowed_roles`).
- `code` UNIQUE global; no recalcular al renombrar el evento.

**Ejemplo `criteria_rule` (osm_activity):**

```json
{
  "metric": "changesets_count",
  "operator": ">=",
  "value": 100
}
```

### 6.3. `osm_profiles`

Identidad OSM **estable por `osm_id`**. El username puede cambiar; otro mapper puede reutilizar un username abandonado.

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| osm_id | BIGINT UNIQUE NOT NULL | ID numérico OSM (openstreetmap.org) |
| osm_username | VARCHAR(255) NOT NULL | Nombre **actual** (actualizable) |
| previous_usernames | TEXT[] | Nombres anteriores de este `osm_id`. Un CSV puede citar uno de ellos; un username ajeno no. |
| osm_username_updated_at | TIMESTAMPTZ | Última sync con API OSM |
| email | VARCHAR(255) | NULL hasta HU-10.5; UNIQUE parcial cuando NOT NULL |
| linked_at | TIMESTAMPTZ | NULL; cuándo se verificó el vínculo email ↔ osm_id |
| osm_deleted_at | TIMESTAMPTZ | NULL. Se escribe cuando `GET /user/{id}` responde **410 Gone**. El perfil, el correo y las insignias ya emitidas se quedan. El job nocturno no vuelve a evaluar ese perfil. |
| created_at | TIMESTAMPTZ | |

**Reglas:**

- Toda emisión/consulta de badge OSM usa **`osm_id`**, no username solo (el username solo sirve para capturar/resolver).
- Username en UI se refresca periódicamente o al buscar por username (resolver → osm_id).
- **Vínculo con eventos (HU-10.5):** canónico = `email` verificado en este perfil (1:1). **No** hay `participant_id`: `participants` es por evento; la vista unificada `/me` busca certificados por el email vinculado tras OAuth mapper + código.
- **Job automático (HU-10.3):** solo perfiles con `email` + `linked_at` (vinculados). Perfiles creados solo por CSV sin vínculo **no** entran al job.

### 6.3.1. `mapper_sessions` (Fase 3, osm.lat)

Sesión del mapper en el área pública (`/me`). **Distinta** de `admin_sessions`.

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| osm_profile_id | UUID FK | |
| token_hash | VARCHAR(64) | Hash del token de cookie `cert_mapper_session` |
| expires_at | TIMESTAMPTZ | |
| created_at | TIMESTAMPTZ | |
| last_seen_at | TIMESTAMPTZ | |

### 6.3.2. `osm_email_link_codes` (Fase 3, osm.lat)

Códigos de un solo uso para verificar posesión del email.

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| osm_profile_id | UUID FK | Mapper autenticado que solicitó el vínculo |
| email | VARCHAR(255) | Email normalizado (`trim`+`lower`) destino del código |
| code_hash | VARCHAR(64) | Hash del código (nunca plaintext en BD) |
| expires_at | TIMESTAMPTZ | Default: created_at + 20 min |
| consumed_at | TIMESTAMPTZ | NULL hasta uso exitoso |
| failed_attempts | INT | Intentos fallidos de ese código |
| contact_opt_in | BOOLEAN | Intención marcada en `/me`. La fila de consentimiento se escribe solo al confirmar, y solo si es verdadero. |
| created_at | TIMESTAMPTZ | |

**Reglas:** invalidar códigos previos no consumidos del mismo `osm_profile_id` al emitir uno nuevo; rate-limit por IP y por perfil al solicitar código.

### 6.3.3. `contact_consents`

Permiso opcional para escribir a alguien sobre OpenStreetMap. No es el correo de los certificados: ese sigue en `participants.email` y `osm_profiles.email` aunque aquí no haya fila.

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| email | VARCHAR(255) UNIQUE | Correo normalizado |
| accepted | BOOLEAN | Vigente o retirado |
| decided_at | TIMESTAMPTZ | Cuándo se aceptó o se retiró |
| text_version | VARCHAR(40) | Versión del texto que se aceptó |
| instance | VARCHAR(20) | Instancia (`osm_lat`, `osm_co`, …) |
| source | VARCHAR(20) | `me` o `csv` |
| created_at | TIMESTAMPTZ | |
| updated_at | TIMESTAMPTZ | |

`erase` borra la fila de ese correo. La descarga de admin solo incluye `accepted` verdadero de la instancia.

### 6.4. `badge_assertions`

| Columna | Tipo | Descripción |
|---------|------|-------------|
| id | UUID PK | |
| uuid | UUID UNIQUE | ID público OB |
| slug | VARCHAR(16) UNIQUE | Permalink `/b/{slug}` |
| badge_class_id | UUID FK | |
| certificate_id | UUID FK | NULL; set si `event_role` — **única** FK del vínculo certificado↔badge |
| osm_profile_id | UUID FK | NULL; set si `osm_activity` |
| recipient_name | VARCHAR(255) | Nombre mostrado. En una insignia `pending` se actualiza al editar el nombre de la persona. `erase` lo deja vacío. Una insignia `issued` conserva el nombre de la emisión. |
| evidence_url | VARCHAR(500) | `/c/slug`, perfil OSM, etc. |
| evidence_metadata | JSONB | Snapshot métricas en emisión |
| status | ENUM | `pending`, `issued`, `revoked` |
| issued_at | TIMESTAMPTZ | |
| revoked_at | TIMESTAMPTZ | NULL |
| revoke_reason | TEXT | NULL |
| assertion_json | JSONB | Cache JSON-LD **opcional**. NULL = generar al vuelo. Invalidar al revocar / cambio de clase o issuer / migración OB 3. |
| created_at | TIMESTAMPTZ | |

**Constraints:**

- UNIQUE `(badge_class_id, certificate_id)` cuando certificate_id NOT NULL.
- UNIQUE parcial `(badge_class_id, osm_profile_id)` donde `osm_profile_id IS NOT NULL AND status <> 'revoked'` — tras revoke OSM se puede volver a emitir el mismo logro.

Ver ciclo de estados en [07-estados-y-ciclo-de-vida.md](./07-estados-y-ciclo-de-vida.md).

**Permalinks:**

```
https://certificados.osm.lat/b/{slug}
https://certificados.ac3.org.co/b/{slug}
```

### 6.5. `badge_import_batches`

Trazabilidad de imports externos (actividad OSM).

| Columna | Tipo |
|---------|------|
| id | UUID PK |
| badge_class_id | UUID FK |
| source_filename | VARCHAR(255) |
| rows_total | INT |
| rows_issued | INT |
| rows_skipped | INT |
| admin_user_id | UUID FK |
| created_at | TIMESTAMPTZ |

---

## 7. Configuración de instancia

Identidad técnica y marca vía ENV; datos legales AC3 vía **tabla `instance_legal`** (bootstrap ENV opcional). Ver [05](./05-personalizacion-multi-instancia.md) y [08](./08-datos-legales-ac3-plantilla.md).

### 7.1. Variables ENV (identidad / ops)

| Clave | Rol | Ejemplo |
|-------|-----|---------|
| `INSTANCE` | Id técnico del despliegue | `osm_lat` \| `ac3` |
| `SITE_NAME` | Nombre visible (marca) | Certificados OSM Latam |
| `PUBLIC_BASE_URL` | Base única: web, permalinks, OG, links en email | https://certificados.osm.lat |
| `SITE_LOGO_URL` / `SITE_PRIMARY_COLOR` / … | Branding | — |
| `LEGAL_*` | Bootstrap opcional AC3 al primer arranque → fila `instance_legal` (incl. `LEGAL_ISSUE_CITY`) + firmante slot 1 | — |
| `DEFAULT_COUNTRY_CODE` | País por defecto formularios | `CO` |

### 7.2. `instance_legal` (Fase 2 — solo AC3)

Singleton lógico: **como máximo una fila** por despliegue. Fuente de verdad editable en pantalla admin (`GET`/`PATCH /api/v1/admin/instance/legal`). Los `LEGAL_*` del ENV solo **siembran** la fila si está vacía al boot.

| Columna | Tipo | Descripción |
|--------|------|-------------|
| id | UUID PK | |
| entity_name | VARCHAR(255) | Razón social |
| nit | VARCHAR(50) | NIT |
| representative | VARCHAR(255) | Representante legal de la entidad (texto institucional; no es la lista de firmantes) |
| issue_city | VARCHAR(100) | NULL; ciudad de **expedición** del documento (pie legal). No es la sede del evento. Ver [08 §2.6](./08-datos-legales-ac3-plantilla.md). |
| disclaimer | TEXT | NULL o texto; máx. 500. Aviso de participación (no título formal). Default de seed: [08 §2.7](./08-datos-legales-ac3-plantilla.md). |
| last_folio | INT | NOT NULL DEFAULT 0; último consecutivo **global** asignado. Solo lo incrementa el sistema al `issued` (no es campo de la pantalla legal). |
| updated_by | UUID FK | `admin_users.id` |
| updated_at | TIMESTAMPTZ | |
| created_at | TIMESTAMPTZ | |

**Render:** capas `legal.*` leen esta tabla y `instance_legal_signers` (no el ENV en caliente). **Snapshot** al pasar a `issued` (AC3, ambos modos): copia JSON a `certificates.legal_snapshot` (incluye `folio`, `signers`, `issue_city`, `disclaimer`, `issued_at`). **osm.lat:** tablas vacías / no usadas; el editor no ofrece capas `legal.*`.

**Folio (decisión cerrada):** serie **global de AC3** (todos los eventos, todos los años). No se reinicia. Se reserva al **primer intento** de emisión (el PDF `generated` necesita el número antes de Puppeteer). Detalle: [08 §2.4](./08-datos-legales-ac3-plantilla.md). `last_folio` **no** se edita por PATCH de la pantalla legal (carrera con emisiones concurrentes). Reset solo por ops SQL si hay desastre.

**Expedición (decisión cerrada):** `issue_city` + `issued_at` en el pie legal; `event_date` / `venue_name` en el cuerpo. [08 §2.6](./08-datos-legales-ac3-plantilla.md).

**Disclaimer (decisión cerrada):** texto de instancia + token `legal.disclaimer`; entra en el snapshot. [08 §2.7](./08-datos-legales-ac3-plantilla.md).

### 7.3. `instance_legal_signers` (Fase 2 — solo AC3)

Lista de firmantes de la instancia. **Decisión cerrada:** N firmas (no exactamente 2). Slots **estables** `1..LEGAL_MAX_SIGNERS` (`LEGAL_MAX_SIGNERS` = **8**): borrar el slot 2 no renumera el 3 (las plantillas no se desalinean).

| Columna | Tipo | Descripción |
|--------|------|-------------|
| id | UUID PK | |
| instance_legal_id | UUID FK | → `instance_legal.id` ON DELETE CASCADE |
| slot | INT | 1..8; índice del token `legal.signer.{slot}.*` |
| name | VARCHAR(255) | Nombre de quien firma |
| title | VARCHAR(255) | NULL; cargo (Presidente, Secretario, …) |
| signature_file_id | UUID FK | → `stored_files`; NULL si aún no hay imagen |

**Constraints:** UNIQUE `(instance_legal_id, slot)`. CHECK `slot BETWEEN 1 AND 8`. Máximo 8 filas por instancia (el UNIQUE de slot lo garantiza). `name` NOT NULL en fila existente; un slot vacío = **no hay fila**.

**Tokens:** `legal.signer.{n}.name`, `legal.signer.{n}.title`, `legal.signer.{n}.signature` (imagen). Capa cuyo `n` no tiene fila → render vacío (no falla la emisión). Firmantes extra sin capa en la plantilla no aparecen en el PDF.

**API:** `GET`/`PATCH /api/v1/admin/instance/legal` incluye `signers[]`. El PATCH reescribe la lista (alta/baja/edición de slots). No compacta índices.

**Bootstrap ENV:** como máximo **el slot 1** (`LEGAL_SIGNER_1_NAME`, `LEGAL_SIGNER_1_TITLE`, `LEGAL_SIGNER_1_SIGNATURE_FILE`). El resto se carga en pantalla admin.

Detalle de tokens y snapshot: [08 §2.5](./08-datos-legales-ac3-plantilla.md).

---

## 8. Formato CSV — participantes evento

**Plantilla en panel:** `GET` de descarga (CSV UTF-8) con los mismos encabezados; el editor la abre en Excel/LibreOffice, completa y sube.

**Import atómico (igual que pregenerados):** validar **todas** las filas; si hay error → no escribir nada; informe de fallos. Lote válido → escribir todo. Imports posteriores = incremental (nuevas altas; rechazar duplicados ya en BD).

**Correo duplicado en el lote o ya en BD (mismo evento, mismo correo, mismo rol):** rechazar. **Mismo correo o mismo documento + otro rol y el mismo nombre:** OK (otro certificado, sin cambiar el nombre). **Mismo correo o mismo documento + nombre distinto:** rechazar. **Correo de una persona y documento de otra:** rechazar. **Completar el correo o el documento que faltaba, con el mismo nombre:** OK, con `participant_update`. **Mismo correo con documentos distintos en el lote:** no importar. **Mismo correo con documento distinto al del participante existente:** rechazar. **Fila sin correo y con documento:** alta válida; sin correo ni documento: error.

**`role` ∉ `events.allowed_roles` (o ausente del catálogo `roles`):** error de validación de **esa fila**; por atomicidad **falla todo el lote**. Informe: campo `role`, valor rechazado. Misma regla en alta individual (HU-6.1 → 400).

Ejemplo: [anexos/csv/participantes-ejemplo.csv](./anexos/csv/participantes-ejemplo.csv).

```csv
full_name;email;country_code;doc_type;doc_number;role;activity_title;venue_code
Ana García;ana@example.org;CO;CC;1234567890;asistente;;
Ana García;ana@example.org;CO;CC;1234567890;voluntario;;
Carlos López;carlos@example.org;CO;CE;987654321;ponente;Mapping con OpenStreetMap;BOG
```

| Columna | Obligatorio | Notas |
|---------|-------------|-------|
| full_name | Sí | |
| email | No, si hay documento completo | Vacío permitido. Si viene, tiene que ser un correo válido. En AC3 el documento sigue siendo obligatorio |
| country_code | Si hay doc / siempre en AC3 | ISO alpha-2 |
| doc_type | Si hay doc / siempre en AC3 | CC, CE, TI… |
| doc_number | Si hay doc / siempre en AC3 | |
| role | Sí | Uno por fila; **debe** ∈ `allowed_roles` del evento |
| activity_title | No | Ponente/tallerista |
| venue_code | No | Si evento multi-sede |

## 9. Formato CSV — awardees badge OSM

**Plantilla en panel:** descarga CSV de ejemplo (mismo formato).

Ejemplo: [anexos/csv/awardees-osm-ejemplo.csv](./anexos/csv/awardees-osm-ejemplo.csv).

```csv
osm_username;osm_id;earned_at;evidence_url
AngocA;;2026-01-15T10:00:00Z;https://www.openstreetmap.org/user/AngocA
mapper_ejemplo;;;
```

| Columna | Obligatorio | Notas |
|---------|-------------|-------|
| osm_username | **Sí** | Nombre OSM actual; poca gente conoce su id numérico |
| osm_id | No | Si viene y no corresponde al username actual ni a un nombre anterior conocido, la fila se rechaza. Si no viene, se obtiene vía API en el import |
| earned_at | No | Default = now |
| evidence_url | No | Default = perfil OSM por **username** actual (`/user/{osm_username}`) |

**Resolución:** en el import, `osm_username` → `osm_id` (cliente OSM; detalle de endpoint en implementación). Persistencia canónica siempre por `osm_id`. Username inexistente o colisión id/username → fila en informe de error (lote atómico = falla todo el archivo).
---

## 10. Carga de certificados pregenerados

Flujo de carga masiva (Must):

1. El editor **descarga la plantilla** CSV desde el panel (encabezados + filas de ejemplo; abre en Excel/LibreOffice).
2. Completa la hoja: columnas mínimas `filename`, `full_name`, `email`, `role` (+ doc en AC3). `filename` debe coincidir exactamente con un archivo del ZIP.
3. Sube hoja **CSV** (UTF-8; delimitador fijo **`;`**) + ZIP con los archivos. Límite del lote **100 MB**. **v1.0 no importa ODS nativo**.
4. Validar **todo el lote**; si hay error → no escribir nada; devolver informe.
5. Imports **incrementales** al mismo evento; rechazar filas que dupliquen certificado ya existente (mismo email + rol) o email con datos conflictivos.
6. Upload 1:1 sigue disponible para correcciones.

**Correspondencia CSV ↔ ZIP (decisión cerrada, lote atómico):**

- `filename` es **solo basename** (p. ej. `ana-asistente.pdf`). Caracteres `/`, `\` o `..` → error de fila. Comparación **case-sensitive**.
- Cada fila CSV debe tener **exactamente un** archivo en el ZIP con ese basename. Si falta, el informe dice «El archivo X está en la hoja, pero no en el ZIP».
- Cada archivo del ZIP (entradas de archivo; directorios vacíos se ignoran) debe tener **exactamente una** fila CSV. Si sobra, el informe dice «El archivo X está en el ZIP, pero no en la hoja». Duplicados de basename en el ZIP o en el CSV → error.
- `role` de cada fila ∈ `allowed_roles` (misma regla que §8).
- Cualquier error → **0 escrituras** + informe (no se “ignoran” extras).

El put de cada archivo al storage sigue [10 §4.2.2](./10-diseno-codigo-y-anexos.md) (put → luego fila BD). Zip-slip / zip-bomb y magic bytes: [10 §10.1.2–10.1.3](./10-diseno-codigo-y-anexos.md).

**Fuera de v1.0:** herramienta de escritorio que lea una carpeta local y prellene `filename`.

Ejemplo de hoja: [anexos/csv/pregenerados-ejemplo.csv](./anexos/csv/pregenerados-ejemplo.csv).

```csv
filename;full_name;email;country_code;doc_type;doc_number;role;activity_title
cert-ana-asistente.pdf;Ana García;ana@example.org;CO;CC;1234567890;asistente;
cert-carlos-ponente.pdf;Carlos López;carlos@example.org;CO;CE;987654321;ponente;Mapping con OpenStreetMap
```

---

## 11. Índices sugeridos

```sql
CREATE UNIQUE INDEX idx_certificates_slug ON certificates(slug);
CREATE INDEX idx_certificates_event ON certificates(event_id);
CREATE INDEX idx_certificates_event_status ON certificates(event_id, status);
CREATE UNIQUE INDEX idx_certificates_participant_role_activity_active
  ON certificates(participant_id, role_code, activity_key) WHERE status <> 'revoked';
CREATE UNIQUE INDEX idx_participants_event_email ON participants(event_id, email);
CREATE UNIQUE INDEX idx_participants_event_document_without_email
  ON participants(event_id, country_code, doc_type_code, doc_number)
  WHERE email IS NULL
    AND country_code IS NOT NULL
    AND doc_type_code IS NOT NULL
    AND doc_number IS NOT NULL;
CREATE INDEX idx_participants_event_doc ON participants(event_id, country_code, doc_type_code, doc_number);
CREATE UNIQUE INDEX idx_badge_assertions_slug ON badge_assertions(slug);
CREATE INDEX idx_badge_assertions_certificate ON badge_assertions(certificate_id);
CREATE INDEX idx_badge_assertions_osm ON badge_assertions(osm_profile_id);
CREATE UNIQUE INDEX idx_badge_assertions_class_osm_active
  ON badge_assertions(badge_class_id, osm_profile_id)
  WHERE osm_profile_id IS NOT NULL AND status <> 'revoked';
CREATE INDEX idx_osm_profiles_osm_id ON osm_profiles(osm_id);
CREATE INDEX idx_osm_profiles_username ON osm_profiles(osm_username);
CREATE UNIQUE INDEX idx_osm_profiles_email ON osm_profiles(email) WHERE email IS NOT NULL;

CREATE UNIQUE INDEX idx_certificate_templates_event_role
  ON certificate_templates(event_id, COALESCE(role_code, ''));
CREATE INDEX idx_badge_classes_type ON badge_classes(type, is_active);
CREATE UNIQUE INDEX idx_badge_classes_event_role
  ON badge_classes(event_id, role_code) WHERE type = 'event_role';
CREATE INDEX idx_events_year_status ON events(year, status);
CREATE UNIQUE INDEX idx_country_identity_country_type
  ON country_identity_config(country_code, doc_type_code);
CREATE UNIQUE INDEX idx_certificates_folio
  ON certificates(folio) WHERE folio IS NOT NULL;
CREATE UNIQUE INDEX idx_instance_legal_signers_slot
  ON instance_legal_signers(instance_legal_id, slot);
CREATE INDEX idx_permalink_access_log_accessed ON permalink_access_log(accessed_at);
CREATE INDEX idx_permalink_access_log_certificate ON permalink_access_log(certificate_id);
```
