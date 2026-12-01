# Plan de implementación — 3 fases

**Versión:** 1.0  
**Fecha:** 2026-06-06 (estado de implementación actualizado noviembre 2026)  
**Propósito:** Guía con la que se construyó el sistema en **tres entregas secuenciales**. Cada fase produce software desplegable y testeable.  
**Estado:** fases **1, 2 y 3 implementadas** en [certificados.osm.lat](https://certificados.osm.lat). Los prompts de las secciones 2.5 / 3.4 / 4.4 son **histórico** (sirvieron para arrancar cada fase; no hace falta volver a ejecutarlos).

Referencias: [01 — Visión](./01-vision-y-alcance.md), [02 — Historias de usuario](./02-historias-de-usuario.md).

---

## 1. Decisiones técnicas (cerradas)

Estas decisiones cierran los huecos que quedaban abiertos en la especificación funcional.

### 1.1. Stack

| Capa | Tecnología | Motivo |
|------|------------|--------|
| Lenguaje | **TypeScript 5.x** | Tipado, ecosistema amplio, bueno para IA |
| Monorepo | **pnpm workspaces** | `apps/api`, `apps/web`, `packages/shared` |
| API | **NestJS 11** | Módulos claros, DI, guards, validación |
| ORM / migraciones | **Prisma 6** + PostgreSQL 16 | Schema declarativo, migraciones reproducibles |
| Validación | **Zod** (shared) + `class-validator` (API) | Contratos compartidos front/back |
| Cola de jobs | **BullMQ** + **Redis 7** (**Fase 3**) | Jobs OSM |
| Almacenamiento archivos | **S3-compatible** (MinIO en dev y **prod en cada servidor**) | PDFs, pregenerados, firmas |
| PDF | **Puppeteer** (HTML → PDF) | Mismo HTML que preview web |
| Frontend | **React 19** + **Vite 6** + **TanStack Query** | Admin + páginas públicas |
| UI admin | **shadcn/ui** + **Tailwind CSS 4** | Kit de partida; **no** sustituye HU-1.6 (WCAG 2.2 AA verificada) |
| Editor plantillas | **react-konva** (canvas 2D) | Arrastrar capas, exportar `layout` JSONB |
| Auth admin | **OAuth OSM** + sesiones httpOnly (cookie) | Sin password local; sin JWT en localStorage |
| Rate limiting | `@nestjs/throttler` | Búsqueda **y** permalinks públicos (Fase 1) |
| Captcha búsqueda | **Cloudflare Turnstile** (Fase 3) | Anti-abuso adicional; no reemplaza throttle |
| Email | **Nodemailer** + SMTP | F3: enlace `/c/` + códigos HU-10.5 (Must osm.lat). F1: solo si `OPS_ALERT_EMAIL` |
| Contenedores | **Docker Compose** (dev/prod) | F1: API+web+Postgres+MinIO; Redis desde F3 |
| CI | **GitHub Actions** | PostgreSQL 16, MinIO, `prisma migrate deploy`, `pnpm lint`, `pnpm test` |
| Tests API y web | **node:test** | `src/**/*.spec.ts` en `apps/api` y `apps/web` |
| Tests compartidos | **Vitest** | `packages/shared` |
| BD de test | **PostgreSQL** (servicio de CI o local) | Integración con Prisma |

### 1.2. Reglas de negocio cerradas

| Tema | Decisión |
|------|----------|
| **Estado del evento** | `draft` \| `active`. Evento pasado sigue `active` (certificados visibles en búsqueda y permalink). `draft` = preparación, **invisible en búsqueda**; permalinks `/c/` `/b/` **sí resuelven** (también si nunca fue `active`). **`draft` → `active`** de un evento `generated` (`pregenerated_only=false`) **exige** `default_template_id`; si no, 400. El evento `generated` no se crea ya `active`. |
| **Evento `active` → `draft`** | Sale de búsqueda pública (todos los certificados del evento); permalinks siguen vivos. |
| **BadgeClass event_role** | `UNIQUE (event_id, role_code)`; upsert al guardar `allowed_roles`. `code` estable e **inmutable** al renombrar evento. `GET /badges/classes/{id}.json` si la clase existe (aunque evento `draft`). |
| **Plantillas** | Default = `role_code` NULL + `events.default_template_id`. `UNIQUE (event_id, role_code)`. `template_id` del certificado se **fija al crear pending**. Sin plantilla resoluble → **no** se crea el `generated`. Tokens canónicos: [04 §5](./04-flujos-funcionales.md) (`certificate_slug` ≠ `permalink` ≠ `permalink_qr`). |
| **Emisión certificado** | `pending` → `issued` **solo** vía `GET /api/v1/public/certificates/{slug}` (metadata), si el request **no** es crawler/preview. UI `/c/` y búsqueda llaman siempre a metadata antes de `/file`. Tras `PDF_MAX_ISSUE_ATTEMPTS` fallos → `failed` (sin más Puppeteer hasta `retry-issue`). **Decisión cerrada:** sin emisión forzada, ZIP de PDFs ni impresión desde el panel ([07 §3.2](./07-estados-y-ciclo-de-vida.md#32-emisión-masiva-e-impresión--decisión-cerrada)). |
| **Datos legales AC3** | Tabla `instance_legal` (singleton) + `instance_legal_signers` (N slots 1..8) + pantalla admin; ENV `LEGAL_*` solo bootstrap (firmantes: slot 1). Folio **global**; ciudad de expedición en config; fecha de expedición = `issued_at` (≠ `event_date`); disclaimer de participación (default de seed, snapshot). Al `issued` (AC3, **ambos** modos): `legal_snapshot`. En `generated` se incrusta en el PDF. `/c/` de un `issued` **no** lee config vigente. |
| **Preview plantilla** | Usa `instance_legal` **actual** (no snapshot). |
| **Pregenerados AC3** | El archivo no se re-renderiza (legal visual ya va en el upload). Igual se escribe `legal_snapshot` al `issued` para `/c/` y verify. |
| **Slug permalink** | `nanoid` alfabeto `[A-Za-z0-9_-]`, **12 caracteres**; columna `VARCHAR(16)` (margen). Unique violation → retry máx. **5**; agotar → 500 `SLUG_COLLISION`. No se reciclan slugs `revoked`. Mismo criterio en `/b/`. |
| **Rol vs `allowed_roles`** | Alta y CSV (participantes y pregenerados): `role` debe ∈ `events.allowed_roles` y el catálogo `roles`. Si no → 400 / error de fila; lote atómico = 0 escrituras. |
| **CSV ↔ ZIP pregenerados** | Bijección basename: falta, sobrante, duplicado o path (`/` `..`) → falla el lote. |
| **PDF** | A4 **landscape** @ **150 DPI** (canvas 1754×1240 px) en v1.0; tipografías abiertas embebidas; Puppeteer HTML→PDF. El campo `layout.canvas.orientation` existe por forward-compat; el editor **no** ofrece retrato en v1.0. |
| **OAuth OSM** | Solo scopes de lectura de identidad (`read_prefs` o mínimo equivalente); sin escritura en OSM. |
| **Sesión admin** | Cookie `cert_session` + tabla **`admin_sessions`** en PostgreSQL (F1/F2 sin Redis). |
| **Email participante** | Opcional si hay documento completo (país + tipo + número). Al menos uno de los dos; si falta ambos: «Falta el correo o el documento: se necesita al menos uno». Correo presente se normaliza (`trim`+`lower`) y es **UNIQUE `(event_id, email)`**; NULL no choca con NULL. Sin correo, unicidad por evento + documento. El mismo correo con documentos distintos en un CSV no se importa. Misma persona + otro rol = OK. Búsqueda pública sin cambios: sin correo solo se encuentra por documento. |
| **Documento** | Al guardar y buscar: `trim` + estrategia `country_identity_config.normalize` (`digits` \| `alnum` \| `raw`); validar regex **después**. Sin `if` por país. País obligatorio en búsqueda por documento. Detalle: [03 §3.2](./03-modelo-de-datos.md). |
| **CSV import (participantes y pregenerados)** | Atómico; solo CSV (no ODS nativo); error → 0 filas + informe; luego incremental. |
| **Contrato `/c/`** | SPA HTML verify; API metadata (lazy issue); binario `…/file`. **`/file` en `pending`/`failed` → 409** (no emite). |
| **Emisión concurrente** | Lock por `certificate_id` en `transitionToIssued`; fallo PDF transitorio → `pending` + 503; al umbral → `failed`. |
| **Put MinIO → luego DB** | Nunca `issued` sin objeto. Clave `certs/{id}/{sha256}`. Huérfano si UPDATE falla: compensación delete + GC ops 24 h. [10 §4.2.2](./10-diseno-codigo-y-anexos.md). |
| **Crawlers / Open Graph** | Detectar UA de preview (LinkedIn, WhatsApp, Slack, …): metadata/OG **sin** emitir (`PREVIEW_BOT_UA_REGEX`). |
| **Búsqueda pública** | Solo email **o** (país + tipo + número de documento). Rate limit: **10 req/min/IP**. Documento normalizado al comparar. |
| **Permalinks públicos** | Rate limit: **60 req/min/IP** en `/c/`, descarga PDF, (Fase 2+) `/b/` y `GET /api/v1/verify/c|b/{slug}`. **Sin** verify en lote en v1.0. |
| **Carga PDF** | `PDF_CONCURRENCY=1` por defecto **y** de diseño ([01 §5.1](./01-vision-y-alcance.md#51-volumen-y-desempeño--decisión-cerrada): 50–200 certs/evento). `PDF_MAX_ISSUE_ATTEMPTS=5`; PDF `issued` siempre desde MinIO (sin regenerar). |
| **Bots / scrapers** | `robots.txt` + sin sitemap de slugs; Turnstile en búsqueda en Fase 3; crawlers OG no emiten (fila anterior). Ver [10 §10](./10-diseno-codigo-y-anexos.md#10-seguridad-abuso-y-protección-de-carga). |
| **Trust proxy** | `TRUST_PROXY=0` dev; `1` detrás de un Caddy/nginx. Throttler usa IP del hop de confianza. |
| **Uploads / ZIP** | Magic bytes + límites de decode; zip-slip (`..` `/`) y zip-bomb (200 MB / ratio 100). [10 §10.1](./10-diseno-codigo-y-anexos.md). |
| **Puppeteer** | No-root; abort de red salvo `data:`; `PUPPETEER_NO_SANDBOX` solo con no-root. |
| **Cifrado reposo** | Ops: volúmenes y backups cifrados. App sin cifrado por columna. |
| **Migraciones / alertas ops** | Sin Prometheus. Backup → `migrate deploy` → `/ready`; rollback = restore pareado. Correo periódico a `OPS_ALERT_EMAIL` (`failed`, pending atascado, `/ready`); no alertar `pending` lazy. [10 §8.1](./10-diseno-codigo-y-anexos.md#81-migraciones-rollback-y-alertas-ops--decisión-cerrada). |
| **Verify `/c/` legal AC3** | `issued`: muestra `legal_snapshot` del certificado, no config actual. `pending`/`failed`: sin bloque legal estructurado. |
| **Issuer OB AC3** | `issuer.json` lee `instance_legal` **actual** (nombre/NIT vigentes para nuevas emisiones). |
| **Badge pending** | Se reserva slug `/b/` al crear certificado `pending`; badge público solo en `issued`. Visitar `/b/` pending **no** emite el certificado. BadgeClass `event_role`: ver fila **BadgeClass event_role**. Imagen default = logo instancia si no hay upload. |
| **Vínculo cert↔badge** | Solo FK `badge_assertions.certificate_id` (sin FK inversa en `certificates`). |
| **Open Badges (formato)** | **v2.0 hosted** (deuda de durabilidad). Destino = **OB 3.0** + `proof` (post-v1.0; IDs estables, `public_key` reservada). [06 §1.1](./06-open-badges.md#11-camino-a-open-badges-30). |
| **Autenticidad PDF** | Permalink oficial + `checksum_sha256` público e `issued_at` en `/c/` (F1) y verify (F2). Sin PAdES en v1.0. [10 §10.2](./10-diseno-codigo-y-anexos.md#102-modelo-de-autenticidad-decisión-cerrada). |
| **Revocación** | F2 Must: `POST …/certificates/{id}/revoke` y `POST …/badges/{id}/revoke`. Motivo opcional. Cascada cert → badge evento. |
| **Corrección de emitidos** | **Revocar + alta nueva** (nuevo slug). Sin PATCH/regenerar PDF `issued`. UNIQUE parcial excluye `revoked` (incluye `failed`). En `pending`/`failed` sí se puede editar/reemplazar (F1+); `retry-issue` desde `failed`. |
| **Plantilla fondo** | `certificate_templates.background_file_id` → `stored_files`. |
| **Soft-delete evento** | Sale de listados y búsqueda; permalinks `/c/` y `/b/` **siguen vivos**. |
| **OSM — vínculo email (HU-10.5)** | **Must F3 osm.lat.** OAuth público (mismo client, redirect distinto) + cookie `cert_mapper_session` + `mapper_sessions` + `osm_email_link_codes` (TTL 20 min) + SMTP. Vista `/me` solo con sesión. `osm_profiles.email` + `linked_at` (1:1); sin `participant_id`. |
| **OSM — resolución usuario** | `GET https://api.openstreetmap.org/api/0.6/user/{osm_id}.json` |
| **OSM — fuentes de métricas** | **Por métrica**, no un proveedor global. Canónico: [06 §5.1](./06-open-badges.md). Must F3 (`account_age_years`, `changesets_count`, `traces_count`) → **OSM API user**. Sin Overpass obligatorio. |
| **OSM — candidatos del job** | Solo `osm_profiles` con **email vinculado** (`linked_at`). Sin descubrimiento masivo ni listas por BadgeClass. Import CSV (HU-10.2) es el camino masivo sin login. |
| **OSM — CSV awardees** | **`osm_username` obligatorio**; `osm_id` opcional (si viene, debe coincidir). Resolver username→id en el import. |
| **OSM — job schedule** | Cron diario 03:00 UTC (BullMQ repeatable job) |
| **Catálogo BadgeClass OSM inicial** | Canónico: [06 §5.1](./06-open-badges.md) — p. ej. `osm-changesets-100`, `osm-account-5y`, `osm-traces-1000`; métricas `changesets_count`, `notes_closed`, … (osm.lat) |
| **i18n** | **Español** en v1.0; cadenas UI/API externalizadas (archivos de locale) para traducir después sin reescribir lógica. |
| **CSV** | Delimitador fijo **`;`**. UTF-8. Sin detección ni parámetro por import. |
| **Catálogos roles / tipos doc** | Solo **seed YAML** en el repo + `prisma/seed` (redeploy). Cada tipo de doc trae `normalize` (`digits` \| `alnum` \| `raw`). Sin pantalla admin en v1.0. |
| **Sede (venue)** | Import/alta escriben `certificates.venue_id` (y opcionalmente espejo en participante). Token `venue_name`: lee certificado → fallback `participants.venue_id`. |
| **AC3 “avalado”** | Todos los eventos de la instancia AC3 usan datos legales (`legal.*` en plantillas `generated`; `legal_snapshot` en `/c/` de **ambos** modos). **Sin** flag `endorsed` por evento. |
| **ZIP pregenerados** | MIME `application/zip` (+ archivos internos pdf/png/jpg). Límite lote CSV+ZIP: **100 MB**. Uploads sueltos (fondo, 1:1): **10 MB**. CSV↔ZIP biyectivo ([03 §10](./03-modelo-de-datos.md)). |
| **Soft-delete restore** | Solo SQL: `UPDATE events SET deleted_at = NULL WHERE id = …`. Sin API/UI. Documentado en [11](./11-manuales-ops-y-usuario.md). |
| **Supresión datos titular** | **v1.0 Must F2:** `POST …/participants/{id}/erase` (HU-8.4). Portal de auto-baja = [01 §11](./01-vision-y-alcance.md#11-evolución-futura-post-v10). |
| **Correo (canónico)** | (1) `participants.email` = identidad, UNIQUE por evento; **no** se envía mail en F1/F2 (el editor copia el permalink). (2) `PRIVACY_CONTACT_EMAIL` = canal ARCO humano, no SMTP. (3) `OPS_ALERT_EMAIL` = digest ops, opcional F1 si hay `SMTP_*`. (4) **SMTP F3:** códigos HU-10.5 (Must osm.lat) + `POST …/certificates/{id}/send-link` (reenviar = mismo POST; 1/15 min por cert, 50/h instancia). **Sin** parser de rebotes; bounce = logs del proveedor + corrección manual. |
| **Hosting código** | GitHub (repo `certificados`) |
| **Hosting producción** | **Servidor comunitario osm.lat** + **servidor institucional AC3** (`ac3.org.co`); Docker Compose en cada uno, datos aislados |

### 1.3. Estructura del monorepo

```
certificados/
├── apps/
│   ├── api/          # NestJS
│   └── web/          # React (admin + público)
├── packages/
│   └── shared/       # tipos, Zod schemas, constantes
├── docker-compose.yml
├── pnpm-workspace.yaml
└── docs/
```

### 1.4. API — prefijo y autenticación

- Base: `/api/v1`
- Admin: cookie **`cert_session`** (`SESSION_COOKIE_NAME`) tras OAuth OSM (`GET /api/v1/admin/auth/osm/callback`)
- Público: sin auth; **throttling obligatorio** en `/public/*`, `/c/*` y (Fase 2+) `/b/*` — ver [10 §10](./10-diseno-codigo-y-anexos.md#10-seguridad-abuso-y-protección-de-carga).

Contratos detallados se generan en Fase 1 (OpenAPI en `apps/api/openapi.yaml`).

---

## 2. Fase 1 — Núcleo de certificados (osm.lat)

**Estado:** **Hecha** (osm.lat).

**Objetivo:** Emitir y consultar certificados de evento en una instancia. Desplegable en producción para un evento piloto.

**Duración orientativa:** 2–4 semanas (IA + revisión humana).

### 2.1. Entregables

| # | Entregable |
|---|------------|
| F1.1 | Monorepo según [10-diseno-codigo-y-anexos.md §2](./10-diseno-codigo-y-anexos.md), Docker Compose, Prisma schema núcleo |
| F1.2 | Auth admin OAuth OSM + roles `admin` / `editor` + gestión usuarios (HU-7.4) |
| F1.3 | CRUD eventos (`draft`/`active`), sedes, participantes |
| F1.4 | Import CSV participantes + **descarga de plantilla** CSV |
| F1.5 | Plantillas: upload fondo + editor Konva; plantilla por rol; tokens canónicos `full_name`, `document`, `role_label`, `activity_title`, `event_name`, `venue_name`, `event_date`, `certificate_slug`, `permalink`, `permalink_qr` |
| F1.6 | Generación PDF (Puppeteer) + almacenamiento MinIO; **PDF inmutable** al pasar a `issued` |
| F1.7 | Certificados `generated`/`pregenerated`; import sheet+ZIP (lote ≤ **100 MB**, `;`) + plantilla CSV |
| F1.8 | Estados `pending` → `issued` vía metadata (no crawler); `pending`/`failed` → `/file` 409; umbral de fallos → `failed` + `retry-issue` |
| F1.9 | Permalink público: SPA `/c/{slug}` + API metadata + `/file` (lazy issue con lock). `issued`: `checksum_sha256` e `issued_at` en metadata y en la página. |
| F1.10 | Búsqueda pública por email o documento |
| F1.11 | Multi-rol: un certificado por rol |
| F1.12 | Seed `country_identity_config` (Colombia CC/CE/TI, `normalize: digits`) + roles desde YAML anexos |
| F1.13 | Tests unitarios + integración (ver §11) |
| F1.14 | `GET /health`, `GET /ready` ([10 §8](./10-diseno-codigo-y-anexos.md)) |
| F1.15 | `.env.example` en raíz del repo; seeds YAML + CSV en `docs/anexos/` |
| F1.16 | Anti-abuso y carga: rate limit + `TRUST_PROXY`, `robots.txt`, semáforo PDF, Puppeteer no-root/sin fetch remoto, zip-slip/bomb, magic bytes — [10 §10](./10-diseno-codigo-y-anexos.md#10-seguridad-abuso-y-protección-de-carga) |
| F1.17 | Página `/privacy` (HU-8.3) + enlaces footer/búsqueda/`/c/`; placeholder de aviso; `PRIVACY_CONTACT_EMAIL` |
| F1.18 | HU-7.5: persistir `audit_log` (catálogo F1) + `GET /api/v1/admin/audit-log` + pantalla `/admin/audit` (solo admin) |
| F1.19 | Job alertas ops ([10 §8.1](./10-diseno-codigo-y-anexos.md#81-migraciones-rollback-y-alertas-ops--decisión-cerrada)): log y, si hay SMTP + `OPS_ALERT_EMAIL`, correo |
| F1.20 | HU-1.6: WCAG 2.2 AA en `/`, `/c/`, `/privacy`, `/about` y formularios admin; tests axe; excepción Konva |

### 2.2. Historias de usuario incluidas

| ID | Notas |
|----|-------|
| HU-1.1 | Permalink (OG tags en Fase 2) |
| HU-1.2 | Búsqueda por identidad (solo certificados; badges en F2/F3) |
| HU-1.2b | Sin listado por evento |
| HU-1.3 | Verificación en `/c/` (hash + fecha; API JSON en Fase 2) |
| HU-1.4 | Datos correctos en PDF |
| HU-2.1 | Multi-rol |
| HU-2.2 | Plantilla distinta por rol. Ya está en la fase 1; la fase 2 no la repite. |
| HU-3.1 | Editor visual (versión Konva funcional) |
| HU-4.1 | Pregenerados + import sheet+ZIP + plantilla CSV descargable |
| HU-4.2 | Evento `pregenerated_only` |
| HU-5.1 – HU-5.4 | Eventos, sedes, identificación |
| HU-6.1, HU-6.2 | Alta individual + CSV + plantilla descargable |
| HU-7.1 | Login OAuth OSM |
| HU-7.4 | Gestión usuarios panel (asignar roles) |
| HU-7.3 | Revocación del certificado (sin badge ni verify JSON) |
| HU-7.5 | Audit log acciones sensibles (catálogo F1; lectura admin) |
| HU-8.1 | Branding vía ENV (`SITE_*`) + atribución software (`SOFTWARE_*`, `/about`, health) — [05 §10](./05-personalizacion-multi-instancia.md#10-atribución-del-software-multi-instancia) |
| HU-8.3 | Aviso `/privacy` |
| HU-1.6 | Accesibilidad WCAG 2.2 AA (público F1 + formularios admin; no el lienzo Konva) |

**Fuera de Fase 1:** Open Badges, AC3 legal, revocación de badges, verify JSON, OSM badges, Open Graph, **SMTP** (envío de enlace), dashboard de métricas (HU-7.2), **erase ARCO** (HU-8.4, F2). La revocación del certificado sí está.

### 2.3. Tablas Prisma (Fase 1)

`country_identity_config`, `roles`, `events`, `venues`, `participants`, `certificate_templates`, `certificates`, `stored_files`, `admin_users`, `admin_sessions`, `audit_log`, `permalink_access_log`.

### 2.4. Criterio de aceptación de fase

```text
1. Admin crea evento **draft**, plantilla default, lo activa, carga 3 participantes (2 roles en uno). Activar sin plantilla → 400.
2. Participante busca por cédula → ve todos sus certificados (eventos pasados incluidos).
3. Abre /c/{slug} → pending→issued, descarga PDF correcto.
4. Sube certificado pregenerado → permalink sirve archivo fijo.
5. Evento draft no aparece en búsqueda; permalinks `/c/` en draft **sí** resuelven.
6. Exceso de búsquedas o de hits a /c/ desde la misma IP → 429; segunda visita a /c/ issued no lanza Puppeteer.
7. Tras N fallos de PDF el certificado queda `failed`; metadata posterior no lanza Puppeteer; admin `retry-issue` vuelve a `pending`.
8. `/c/` de un `issued` muestra `checksum_sha256` e `issued_at`; coinciden con `stored_files` y con la descarga.
9. `/privacy` responde 200; footer y búsqueda enlazan; el texto no dice que el sistema “no trata datos”.
10. Import CSV aceptado deja fila `participant_csv_import`; `GET /api/v1/admin/audit-log` 200 para admin y 403 para editor.
11. Job ops: un `failed` produce `OPS_ALERT` (log o mail); un `pending` sin intentos **no**.
12. `/` y `/c/` recorribles con teclado; axe sin violaciones serious/critical (HU-1.6).
```

### 2.5. Prompt sugerido para IA (Fase 1) — histórico

> *(Conservado como referencia; la fase ya está entregada.)*
>
> Implementa Fase 1 según `docs/09-plan-de-implementacion.md` sección 2, `docs/10-diseno-codigo-y-anexos.md` (incluir **§10 seguridad/abuso/carga**, Puppeteer no-root, zip-slip/bomb, `TRUST_PROXY`, magic bytes, **§8.1** migrate/alertas ops sin Prometheus) y `docs/03-modelo-de-datos.md`. Stack: NestJS + Prisma + React + Puppeteer + Konva. Una instancia osm.lat. Rate limit en búsqueda y permalinks; PDF issued solo desde storage; `robots.txt`. Persiste `audit_log` (catálogo F1, HU-7.5) en la misma transacción que el efecto; `GET /api/v1/admin/audit-log` solo admin. HU-1.6: WCAG 2.2 AA en `/`, `/c/`, `/privacy`, `/about` y formularios admin (tests axe); el lienzo Konva es excepción. No implementes Open Badges ni capas `legal.*`. Incluye tests (§11), health checks (doc 10 §8), openapi (doc 10 §13), anexos ENV/seeds.

---

## 3. Fase 2 — Open Badges + AC3

**Estado:** **Hecha** en código (osm.lat con badges de evento + revocación). Despliegue `INSTANCE=ac3` pendiente del servidor institucional.

**Objetivo:** Badge automático por certificado, instancia institucional AC3, revocación.

**Prerequisito:** Fase 1 desplegada y estable.

**Duración orientativa:** 2–3 semanas.

### 3.1. Entregables

| # | Entregable |
|---|------------|
| F2.1 | Tablas `badge_issuers`, `badge_classes`, `badge_assertions`, `instance_legal`, `instance_legal_signers` |
| F2.2 | Issuer OB + endpoints JSON-LD + `revocationList` (`GET /badges/revocations.json`) + **API verify** `GET /api/v1/verify/c/{slug}` (`checksum_sha256`, `issued_at`) y `/b/{slug}` |
| F2.3 | Badge `event_role`: `pending` al crear certificado; `issued` al emitir certificado. Es **uno por certificado** (persona + rol + actividad). La clase sigue siendo una por rol del evento y no cambia. |
| F2.4 | Página pública `GET /b/{slug}` + JSON-LD; misma AA que `/c/` (HU-1.6) |
| F2.5 | Revocación del badge (`badge_revoke`). El certificado ya se revoca en la fase 1 (`certificate_revoke`); la fase 2 extiende esa revocación al badge. |
| F2.6 | Config legal AC3: **pantalla admin** + capas `legal.*` en editor |
| F2.7 | `legal_snapshot` al pasar a `issued` (AC3: `generated` y `pregenerated`) |
| F2.8 | Segundo perfil de despliegue (docker compose / ENV `INSTANCE=ac3`) |
| F2.9 | Open Graph en `/c/` y `/b/` |
| F2.10 | En `/b/`, botón "Copiar enlace de la insignia" para pegarlo en cualquier mochila |
| F2.11 | HU-3.2 preview con datos de ejemplo |
| F2.12 | Plantilla por rol: **ya entregada en la fase 1** (HU-2.2). La fase 2 no la vuelve a implementar. |
| F2.13 | Tests unitarios + integración badges, legal_snapshot, revocación (ver §11) |
| F2.14 | HU-8.4: `POST …/participants/{id}/erase` (solo admin) + audit `participant_erase` |

### 3.2. Historias de usuario incluidas

| ID | Notas |
|----|-------|
| HU-1.5 | Legal AC3 en certificado |
| HU-2.2 | Ya está en la fase 1. La fase 2 no la repite. |
| HU-3.2 | Preview plantilla |
| HU-7.2 | Dashboard básico (conteos eventos/certificados/badges) — Should |
| HU-7.3 | El certificado ya se revoca en la fase 1. La fase 2 revoca el badge. |
| HU-8.2 | Config legal AC3 |
| HU-8.4 | Supresión ARCO (admin erase) |
| HU-9.1 – HU-9.3 | Badges de evento + issuer |

**Fuera de Fase 2:** badges `osm_activity`, jobs OSM, import awardees, vinculación email/OSM.

### 3.3. Criterio de aceptación de fase

```text
1. Certificado osm.lat issued → badge /b/{slug} verificable (JSON-LD válido).
2. Revocar certificado → badge revocado + fila `audit_log` `certificate_revoke`.
3. Instancia AC3: PDF muestra NIT/rep legal del momento de emisión.
4. Cambiar NIT en config → certificados viejos sin cambios; uno nuevo con NIT nuevo.
5. og:tags presentes en /c/ y /b/.
```

### 3.4. Prompt sugerido para IA (Fase 2) — histórico

> *(Conservado como referencia; la fase ya está entregada en código.)*
>
> Sobre el código de Fase 1, implementa Fase 2 según `docs/09-plan-de-implementacion.md` sección 3, `docs/06-open-badges.md` y `docs/08-datos-legales-ac3-plantilla.md`. Emisión Open Badges = **2.0 hosted**. Añade `legal_snapshot` al `issued` en AC3 (ambos modos; pregenerado sin reescribir el archivo). No implementes osm_activity ni jobs OSM. Incluye tests unitarios e integración (§11).

---

## 4. Fase 3 — Badges OSM + operación completa

**Estado:** **Hecha** (osm.lat).

**Objetivo:** Completar v1.0 osm.lat (badges de actividad OSM) y pulido operativo.

**Prerequisito:** Fase 2 desplegada en osm.lat (AC3 puede quedar solo event_role).

**Duración orientativa:** 2–3 semanas.

### 4.1. Entregables

| # | Entregable |
|---|------------|
| F3.1 | Tablas `osm_profiles`, `mapper_sessions`, `osm_email_link_codes` |
| F3.2 | BadgeClass `osm_activity` + CRUD admin |
| F3.3 | Import CSV awardees (`osm_username` obligatorio → resolver `osm_id`) + descarga de plantilla |
| F3.4 | Job BullMQ sobre perfiles **con email vinculado**: métricas API user (antigüedad, changesets, trazas); mapping_days Should |
| F3.5 | Búsqueda **pública** badges OSM por `osm_id` / username |
| F3.6 | HU-10.5 vinculación OSM ↔ email (**Must**): OAuth público + códigos + `/me` + SMTP |
| F3.7 | Turnstile en formularios públicos |
| F3.8 | SMTP: `POST …/certificates/{id}/send-link` (reenviar = mismo; tope 1/15 min/cert, 50/h); From dedicado; **sin** parser de rebotes |
| F3.9 | Filas de audit de jobs OSM (`osm_job_run`, `admin_user_id` NULL) + import awardees; dashboard HU-7.2 (métricas) |
| F3.10 | Seed BadgeClass OSM según catálogo [06 §5.1](./06-open-badges.md) |
| F3.11 | Tests integración OSM (mocks + opcional live) |
| F3.12 | Manual de operación **entregado** en [ops.md](./ops.md): backup **BD + MinIO** off-host, orden migrate, `OPS_ALERT_EMAIL`, SMTP reputación, secrets |

### 4.2. Historias de usuario incluidas

| ID | Notas |
|----|-------|
| HU-10.1 – HU-10.6 | Badges actividad OSM |
| HU-10.5 | Vinculación identidad |
| HU-7.2 | Dashboard ampliado (jobs, errores sync) |

Todas las HU **Should** restantes quedan cubiertas en Fases 2–3. Lo listado en [evolución futura](./01-vision-y-alcance.md#11-evolución-futura-post-v10) (p. ej. migración OBv3 + firma) **no** entra en ninguna fase.

### 4.3. Criterio de aceptación de fase

```text
1. Import CSV por osm_username → resuelve osm_id → assertions issued con /b/{slug}.
2. Flujo /me: OAuth público → código email → linked_at; vista unificada certificados + badges OSM.
3. Job nocturno emite badge 100-changesets a usuario **con email vinculado** elegible.
4. Búsqueda pública por osm_id/username lista badges de actividad (sin certificados de terceros).
5. Turnstile activo en búsqueda (rate limit ya desde Fase 1).
6. Matriz HU v1.0 completa (sin ítems de evolución futura).
7. `POST …/send-link` encola el permalink; un segundo POST antes de 15 min → 429; no hay endpoint de rebotes.
```

### 4.4. Prompt sugerido para IA (Fase 3) — histórico

> *(Conservado como referencia; la fase ya está entregada.)*
>
> Sobre Fase 2, implementa Fase 3 según `docs/09-plan-de-implementacion.md` sección 4 y épica 10 en `docs/02-historias-de-usuario.md`. Incluye HU-10.5 (**Must**): OAuth público, `mapper_sessions`, `osm_email_link_codes`, `/me`, SMTP. Jobs BullMQ solo sobre perfiles vinculados; fuentes por métrica ([06 §5.1](./06-open-badges.md)). CSV awardees por `osm_username`. Emisión OB = **2.0 hosted**. No implementar evolución futura (`docs/01-vision-y-alcance.md` §11). Incluye tests unitarios e integración con mocks OSM (§11).

---

## 5. Diagrama de fases

```mermaid
flowchart TB
    subgraph F1 ["Fase 1 - Certificados core"]
        A1["Admin + eventos + CSV"]
        A2["Editor Konva + PDF"]
        A3["/c/ + búsqueda"]
    end
    subgraph F2 ["Fase 2 - OB + AC3"]
        B1["Badge event_role"]
        B2["legal_snapshot"]
        B3["Revocación + OG"]
    end
    subgraph F3 ["Fase 3 - OSM + ops"]
        C1["osm_activity badges"]
        C2["Jobs OSM (por métrica)"]
        C3["Turnstile + SMTP"]
    end
    F1 --> F2 --> F3
```

---

## 6. Evolución futura (post v1.0)

Las Fases 1–3 implementan **solo** la especificación v1.0. El catálogo post-v1.0 (migración OBv3 + firma, webhook, plantillas badge, API terceros, retención MinIO, reglas OSM ampliadas, badges OSM en AC3, otras instancias, etc.) está **solo** en:

→ [01 — Visión y alcance §11](./01-vision-y-alcance.md#11-evolución-futura-post-v10)

La hoja de ruta propuesta de la versión 2 (fase 4) está en [01 §11.1](./01-vision-y-alcance.md#111-versión-2-fase-4-hoja-de-ruta-propuesta).

No duplicar esa lista aquí ni en otros documentos.

---

## 7. Referencias

- [Visión y alcance (v1.0 vs futuro)](./01-vision-y-alcance.md#10-alcance-de-la-versión-10)
- [Estados y ciclo de vida](./07-estados-y-ciclo-de-vida.md)
- [Datos legales AC3](./08-datos-legales-ac3-plantilla.md)
- [Modelo de datos](./03-modelo-de-datos.md)
- [Flujos funcionales](./04-flujos-funcionales.md)

---

## 8. Matriz HU → fase de implementación

La especificación funcional (v1.0) describe el producto **completo**. Esta matriz indica **cuándo** implementa cada HU una IA, sin contradecir los criterios de aceptación finales.

| ID | Historia | Fase | Notas |
|----|----------|------|-------|
| HU-1.1 | Permalink | **1** + **2** | F1: `/c/` + descarga; F2: Open Graph |
| HU-1.2 | Búsqueda por identidad | **1** + **2** + **3** | F1: certificados; F2: +badges evento; F3: +badges OSM vinculados |
| HU-1.2b | Prohibir listado por evento | **1** | |
| HU-1.3 | Verificación | **1** + **2** | F1: `/c/` + SHA-256; F2: `/b/` + API `GET /api/v1/verify/c|b/{slug}` |
| HU-1.4 | Datos correctos | **1** | |
| HU-1.5 | Legal AC3 | **2** | Pantalla admin |
| HU-1.6 | Accesibilidad WCAG 2.2 AA | **1** + **2** + **3** | Must. F1: público `/` `/c/` `/privacy` `/about` + formularios admin. F2: `/b/`. F3: `/me`. Lienzo Konva = excepción. |
| HU-2.1 | Multi-rol | **1** | |
| HU-2.2 | Plantilla por rol | **1** | Entregada en la fase 1. La fase 2 no la repite. |
| HU-3.1 | Editor visual | **1** | Konva; capas `legal.*` ocultas hasta F2 |
| HU-3.2 | Preview plantilla | **2** | Should |
| HU-4.1 | Pregenerados + carga masiva (hoja + ZIP) + plantilla CSV | **1** | Plantilla descargable; sin helper de escritorio; status `pending` hasta 1ª visita |
| HU-4.2 | Evento pregenerated_only | **1** | Should |
| HU-5.1 – 5.4 | Eventos, sedes, ID | **1** | Soft-delete: oculta listados/búsqueda; permalinks siguen vivos. **Activar `generated` exige plantilla default.** Ficha del evento: listado `failed` + `retry-issue` (F1). |
| HU-6.1, 6.2 | Alta + CSV + plantilla | **1** | Datos mínimos por instancia; **envío email enlace = F3** (SMTP) |
| HU-7.1 | Login OAuth OSM | **1** | |
| HU-7.2 | Dashboard | **2** + **3** | Should. F2: conteos; F3: jobs. **Listado `failed` + retry-issue es F1 (ficha evento, HU-5.1), no espera a este dashboard.** |
| HU-7.3 | Revocación | **1** + **2** | F1: el certificado (`certificate_revoke`). F2: el badge (`badge_revoke`). |
| HU-7.4 | Gestión usuarios panel | **1** | |
| HU-7.5 | Audit log acciones sensibles | **1** + **2** + **3** | Must. F1: tabla + GET + escrituras F1; F2: revoke/erase/legal; F3: jobs/awardees. |
| HU-8.1 | Branding + atribución software | **1** | `SITE_*` + `SOFTWARE_*` ([05 §10](./05-personalizacion-multi-instancia.md#10-atribución-del-software-multi-instancia)) |
| HU-8.2 | Legal AC3 config | **2** | |
| HU-8.3 | Aviso de privacidad | **1** | `/privacy` |
| HU-8.4 | Supresión ARCO | **2** | Admin `erase`; con revocación |
| HU-9.1 – 9.3 | Badges evento + issuer | **2** | BadgeClass: UNIQUE evento+rol; code inmutable; clase por URL aunque draft |
| HU-10.1 – 10.4, 10.6 | Badges OSM | **3** | Catálogo [06 §5.1](./06-open-badges.md) |
| HU-10.3 | Job reglas OSM | **3** | Should |
| HU-10.5 | Vincular OSM + evento | **3** | **Must** osm.lat; OAuth público + `mapper_sessions` + códigos + `/me` |

---

## 9. Documentos de lectura por fase (IA)

| Fase | Leer obligatorio | No leer aún |
|------|------------------|-------------|
| **1** | 09 §2, **10**, 03 (§1–5), 04 (§1–7, 10), 07, 02 (épica 1–8 excepto 1.5), 05 (§1–3.1, 7), anexos/ | 06, 08, 04 §12–14 |
| **2** | 09 §3, 06, 08, 04 (§8–12, 15), 02 (épica 9, 1.5, 7.3) | 02 épica 10 |
| **3** | 09 §4, 06 (§2.2, 7.2–7.3), 03 (§6), 04 (§13–14), 02 (épica 10) | — |

---

## 10. Checklist — implementación

| # | Criterio | Estado |
|---|----------|--------|
| 1 | Stack definido (NestJS, Prisma, React, Puppeteer, Konva, MinIO) | ✓ |
| 2 | Hosting producción definido (servidores osm.lat + AC3) | ✓ osm.lat en prod; AC3 pendiente de su servidor |
| 3 | Modelo de datos coherente (`instance_legal`; UNIQUE email; FK badge unidireccional) | ✓ |
| 4 | Estados certificado/badge documentados (`failed` dead-letter; `/b/` pending no emite) | ✓ |
| 5 | Tres fases con entregables y criterios de aceptación | ✓ |
| 6 | Matriz HU → fase sin huecos | ✓ |
| 7 | API por fase en flujos (§15) | ✓ |
| 8 | Prompts sugeridos por fase | Histórico (fases ya entregadas) |
| 9 | Reglas negocio cerradas (emisión, legal, búsqueda) | ✓ |
| 10 | OpenAPI se genera en código (Fase 1) | Hecho: `apps/api/openapi.yaml` |
| 11 | Estrategia de pruebas definida (§11) | ✓ |
| 12 | Diseño de código y anexos ([10](./10-diseno-codigo-y-anexos.md)) | ✓ |
| 13 | Revisión por pares incorporada a la spec | ✓ |
| 14 | Fase 1 — certificados core | **Hecha** (osm.lat) |
| 15 | Fase 2 — Open Badges + perfil AC3 | **Hecha** (código; despliegue AC3 aparte) |
| 16 | Fase 3 — badges OSM, `/me`, SMTP, Turnstile | **Hecha** (osm.lat) |

**Veredicto:** el plan por fases está **cerrado en osm.lat**. Queda operativo el despliegue AC3 cuando exista su servidor/DNS, y la evolución post-v1.0 de [01 §11](./01-vision-y-alcance.md#11-evolución-futura-post-v10).

---

## 11. Estrategia de pruebas

Cada fase **debe incluir tests** antes de darse por cerrada. Los criterios de aceptación (§2.4, §3.3, §4.3) se validan con tests automatizados donde sea posible.

### 11.1. Tipos de prueba

| Tipo | Alcance | Cuándo |
|------|---------|--------|
| **Unitario** | Funciones puras, servicios aislados (mocks de BD/repos) | Cada fase |
| **Integración** | API + PostgreSQL real (contenedor), MinIO mock o local | Cada fase |
| **E2E** | Navegador: OAuth admin → crear evento → permalink | Opcional Fase 3 |

**No** se exigen tests de carga ni pen-test en v1.0.

### 11.2. Stack de pruebas

| Capa | Herramienta |
|------|-------------|
| API (unitario e integración) | **node:test**, `node --import tsx --test --test-concurrency=1 src/**/*.spec.ts` |
| Web | **node:test** sobre `apps/web/src/{admin,editor,audit}` |
| Paquete compartido | **Vitest** (`pnpm --filter @certificados/shared test`) |
| BD test | PostgreSQL 16, local o como servicio de CI |
| OSM APIs (por métrica) | **Mocks** en CI; test live manual opcional |
| Puppeteer PDF | Integración que exige que el buffer empiece por `%PDF` y, con Poppler, que el texto tenga el nombre de ejemplo |
| CI | `.github/workflows/ci.yml`: Postgres, MinIO, migraciones, seed, bucket, `pnpm lint` y `pnpm test`. Chrome en `/usr/bin/google-chrome`. Sin `SMTP_HOST` |

### 11.3. Pruebas por fase

#### Fase 1

**Unitarios (ejemplos):**

- Generación de slug (unicidad, formato, retry ante unique_violation).
- Transición `pending` → `issued` en primera visita; `pending` → `failed` al umbral de fallos.
- Validación documento por país (`country_identity_config.normalize` + regex); unitarios de `digits` / `alnum` / `raw`.
- Parser CSV participantes (roles múltiples, sede única inferida).
- Resolución de campos de plantilla → payload de render.

**Integración (ejemplos — mapean a T1–T12, T17–T20 y T22–T26 en [04-flujos §10](./04-flujos-funcionales.md)):**

| Test | Verifica |
|------|----------|
| OAuth OSM callback → sesión | Admin/editor con rol; sin rol ⇒ 403 en APIs |
| CRUD evento + participante + certificado | Alta multi-rol |
| `GET /c/{slug}` / metadata primera visita (humano) | Emisión + PDF almacenado |
| `GET …/file` mientras `pending` o `failed` | **409**; no emite |
| Activar evento `generated` sin plantilla default | **400** |
| Render falla `PDF_MAX_ISSUE_ATTEMPTS` veces | `failed`; metadata posterior sin Puppeteer |
| `POST …/retry-issue` | `failed` → `pending`; siguiente visita emite |
| Metadata con UA preview | 200 sin emitir |
| `GET /c/{slug}` segunda visita | Mismo archivo (inmutable) |
| `POST /public/search` | Búsqueda por documento; evento draft excluido |
| Rate limit búsqueda / permalink | **429** tras umbral (`THROTTLE_*`) |
| `GET /c/{slug}` issued (2ª visita) | Sirve MinIO; **sin** nueva generación Puppeteer |
| Upload pregenerado | Sirve archivo original |
| CSV `role` ∉ `allowed_roles` | **0** filas; informe de fallos |
| ZIP con archivo de más o de menos | Lote **0**; «El archivo X está en el ZIP, pero no en la hoja» / «El archivo X está en la hoja, pero no en el ZIP» |
| ZIP entrada con `..` o path | Rechazo zip-slip; lote **0** |
| Upload PNG/PDF con MIME mentiroso o JS en PDF | **400** `UPLOAD_*` / catálogo PDF rechazado |
| Auth guard | Endpoints admin rechazan anónimo |
| `GET /api/v1/admin/audit-log` | Admin 200; editor **403**; CSV aceptado → fila `participant_csv_import` |
| PATCH rol si falla INSERT audit | **500**; el rol **no** cambia |
| Digest ops | `failed` ⇒ señal `OPS_ALERT`; `pending` sin intentos ⇒ **no** |
| axe `/` y `/c/` issued | 0 violaciones serious/critical; búsqueda usable con teclado |

#### Fase 2

**Unitarios:**

- Copia `instance_legal` + firmantes → `legal_snapshot` al pasar a `issued` (también `pregenerated`; el binario no cambia).
- Folio AC3: primer `transitionToIssued` reserva `last_folio+1`; reintento / `failed` reutiliza el mismo; UNIQUE no recicla revocados.
- Firmantes: slots 1..8 estables; capa sin fila = vacía; borrar slot 1 no renumera el 2.
- Expedición: `legal.issue_date` = `issued_at` (America/Bogota, solo fecha); distinto de `event_date`; preview “—”.
- Disclaimer: seed con default; PATCH no altera `issued` (snapshot).
- Creación `badge_assertion` **pending** al alta certificado; pasa a **issued** con el certificado.
- Revocación en cascada certificado → badge `event_role`.
- `assertion_json` se anula al revocar; GET vuelve a generar.
- `participant_erase`: anonimiza, revoca, borra PDF y log de esos slugs; el email original queda libre.

**Integración (T13, T15, T21 + AC3):**

| Test | Verifica |
|------|----------|
| `GET /b/{slug}` | JSON-LD válido, evidence apunta a `/c/` |
| `GET /badges/issuer.json` | Issuer por instancia; `revocationList` apunta a `/badges/revocations.json` |
| Revocar certificado | `/c/` y `/b/` en estado revocado; fila `audit_log` `certificate_revoke`; assertion JSON **200** + `revoked: true`; uuid en `revocations.json` |
| Revocar badge OSM | `/b/` revoked; certificados intactos |
| Alta tras revoke mismo rol | Nuevo slug; UNIQUE parcial OK |
| Instancia AC3 | PDF `generated` contiene NIT del snapshot; `/c/` de pregenerado muestra snapshot; config nueva no altera PDF ni página viejos |
| `GET /api/v1/verify/c/{slug}` | JSON `{ valid, status, issued_at, checksum_sha256, permalink }` |
| Open Graph | Meta tags presentes en HTML de `/c/` y `/b/` |

#### Fase 3

**Unitarios:**

- Idempotencia import CSV (`osm_id` + BadgeClass).
- Evaluación `criteria_rule` (mock respuesta según fuente de la métrica, p. ej. API user).
- Resolución username → `osm_id`.

**Integración (T14, T16):**

| Test | Verifica |
|------|----------|
| `POST /admin/badges/import` | Emite assertions desde CSV |
| Job BullMQ (sync) | Emite badge si cumple regla (mock API) |
| `POST /public/badges/osm` | Lista badges por `osm_id` |
| Rate limit | 429 tras umbral en búsqueda |
| Vinculación HU-10.5 | Certificados + badges unificados tras link |

**E2E opcional:** Playwright — búsqueda pública → abrir `/c/` → descargar PDF.

### 11.4. Convenciones en el repo

```text
apps/api/src/**/*.spec.ts       # node:test (unitario e integración)
apps/web/src/**/*.spec.ts       # node:test
packages/shared/src/**/*.spec.ts # Vitest
```

Comando raíz: `pnpm test` (shared, API y web). CI falla si lint o tests fallan.

### 11.5. Cobertura mínima orientativa

| Fase | Objetivo |
|------|----------|
| 1 | Servicios de dominio críticos ≥ 80%; endpoints públicos y admin principales cubiertos |
| 2 | Flujos badge + legal_snapshot + revocación con integración |
| 3 | Import OSM + job con mocks; sin regresión Fases 1–2 (`pnpm test` completo) |
