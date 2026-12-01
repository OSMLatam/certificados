# Personalización multi-instancia

**Versión:** 1.0  
**Fecha:** 2026-06-06

---

## 1. Modelo de despliegue

```
┌──────────────────────────────────────────┐
│     GitHub — repo certificados            │
│     TypeScript monorepo (NestJS + React)  │
└────────────────────┬─────────────────────┘
                     │ build imagen Docker / deploy
         ┌───────────┴───────────┐
         ▼                       ▼
┌─────────────────┐     ┌─────────────────┐
│ Servidor        │     │ Servidor        │
│ comunitario     │     │ AC3             │
│ osm.lat         │     │ ac3.org.co      │
│                 │     │                 │
│ certificados    │     │ certificados    │
│ .osm.lat        │     │ .ac3.org.co     │
│                 │     │                 │
│ Docker Compose  │     │ Docker Compose  │
│ ENV: osm_lat    │     │ ENV: ac3        │
│ BD propia       │     │ BD propia       │
│ Storage propio  │     │ Storage propio  │
└─────────────────┘     └─────────────────┘
```

- **Código:** un repositorio en **GitHub** (`certificados`).
- **Producción:** dos servidores **independientes** — infraestructura comunitaria osm.lat e infraestructura equivalente en AC3 — cada uno con su propio Docker Compose.
- **Datos:** bases de datos y almacenamiento de archivos **totalmente aislados** entre instancias.

### 1.1. Hosting producción (decisión cerrada)

| Instancia | Servidor | URL pública |
|-----------|----------|-------------|
| osm.lat | **Servidor comunitario osm.lat** | https://certificados.osm.lat |
| AC3 | **Servidor institucional AC3** (equivalente, misma topología) | https://certificados.ac3.org.co |

**Topología por servidor** (idéntica en ambos; solo cambia ENV y DNS):

```text
Internet → reverse proxy (Caddy o nginx, TLS)
              → contenedor web (React estático + proxy API)
              → contenedor api (NestJS)
              → PostgreSQL 16
              → MinIO (S3 local — PDFs, pregenerados, firmas)
              → Redis 7 (BullMQ) — **desde Fase 3** (jobs OSM)
```

- **No** hay BD compartida ni storage compartido entre osm.lat y AC3.
- **Backups:** responsabilidad de cada operador — **pareados** `pg_dump` (o equivalente) **+** sync del bucket MinIO hacia almacenamiento **off-host** (otro servidor o S3-compatible), **cifrados** en tránsito al destino (age/gpg o SSE). Volúmenes de Postgres y MinIO en disco cifrado en producción. **v1.0:** diarios, retención ≥ 14 días + snapshot pre-migrate ([01 §5.1](./01-vision-y-alcance.md#51-volumen-y-desempeño--decisión-cerrada)). Sin regenerar PDFs `issued` tras restore incompleto.
- **CI:** GitHub Actions construye imagen; cada servidor hace `docker compose pull && up -d` (manual o webhook de deploy).
- Desarrollo local: mismo `docker-compose.yml` con perfiles `osm_lat` / `ac3`.
- **Carga:** hosts compartidos; `PDF_CONCURRENCY=1` (50–200 certs/evento). Rate limits y `robots.txt` según [10 §10](./10-diseno-codigo-y-anexos.md#10-seguridad-abuso-y-protección-de-carga).

---

## 2. URLs oficiales (objetivo)

| Instancia | URL pública | Estado |
|-----------|-------------|--------|
| osm.lat | https://certificados.osm.lat | Comunitario LATAM + badges OSM |
| AC3 | https://certificados.ac3.org.co | Institucional + badges de evento |

Los permalinks usan el dominio de la instancia:

```
https://certificados.osm.lat/c/{slug}
https://certificados.ac3.org.co/c/{slug}
```

---

## 3. Qué se configura por instancia

### 3.1. Identidad visual

| Parámetro | Ejemplo osm.lat | Ejemplo AC3 |
|-----------|-----------------|-------------|
| Nombre del sitio | `SITE_NAME` Certificados OSM Latam | Certificados AC3 |
| Logo | `docker/instances/osm_lat/logo.svg` → `/assets/logo.svg` | `docker/instances/ac3/logo.svg` |
| Favicon | `favicon-32.png` y `favicon-180.png` en esa carpeta | Los de www.ac3.org.co |
| Color principal | `SITE_PRIMARY_COLOR` `#0b3d0b` | `#001487` |
| Acento | `SITE_ACCENT_COLOR` `#7ebc6f` (franja sobre el principal) | `#FF6B5D` |
| Texto footer | `SITE_FOOTER_TEXT` | Asociación de Cartografía Colaborativa de Colombia - AC3, con `SITE_ORG_URL` |
| Acerca de | `SITE_ABOUT_TEXT` vacío: texto genérico | El párrafo de AC3 |
| Insignias | `BADGES_ENABLED=true` | `false`: no emite, `/b/` y `/badges/` responden 404 |
| Cuenta pública | `/osm` y `/me` | No existen |
| Crédito de software | Igual en ambas (ver [§10](#10-atribución-del-software-multi-instancia)) | Idem |
| Aviso de datos | `docs/anexos/privacy-notice.placeholder.md` | `docs/anexos/privacy-notice.ac3.md` |

### 3.2. Datos legales AC3 (tabla `instance_legal` — no plantilla)

**Fuente única de verdad** para textos legales (BD). La **posición** en el certificado se define en el editor visual (capas `legal.*`).

| Campo (BD / UI) | Contenido |
|-----------------|-----------|
| `entity_name` | Razón social |
| `nit` | NIT |
| `representative` | Representante legal (entidad) |
| `issue_city` | Ciudad de expedición (pie legal); [08 §2.6](./08-datos-legales-ac3-plantilla.md) |
| `disclaimer` | Aviso de participación (no título); [08 §2.7](./08-datos-legales-ac3-plantilla.md) |
| `last_folio` | Contador de sistema (no UI). Serie global; [08 §2.4](./08-datos-legales-ac3-plantilla.md) |
| `instance_legal_signers` | N firmantes, slots 1..8 estables (nombre, cargo, imagen); [08 §2.5](./08-datos-legales-ac3-plantilla.md) |

El código **no** lee `LEGAL_*` ni `OB_ISSUER_*` del entorno. Esos nombres se quitaron de `.env.example`. La fila nace vacía (el aviso de participación trae el texto por defecto del seed) y se llena en el panel. Con `BADGES_ENABLED=false` no hay emisor de Open Badges.

**Usos del mismo config:**

| Uso | Cómo |
|-----|------|
| PDF | Capas `legal.*` en `layout` |
| Verify `/c/` | `issued`: muestra `legal_snapshot` del certificado (AC3). `pending`/`failed`: sin bloque legal estructurado. |
| Open Badges Issuer | `name` / `description` del issuer |

osm.lat: sin fila / sin capas `legal.*`.

Detalle: [08-datos-legales-ac3-plantilla.md](./08-datos-legales-ac3-plantilla.md).

### 3.3. Operación

| Parámetro | Descripción |
|-----------|-------------|
| `DATABASE_URL` | Conexión BD aislada |
| `STORAGE_BUCKET` | Plantillas y archivos pregenerados |
| `PUBLIC_BASE_URL` | Base para permalinks y OG tags |
| `THROTTLE_*` / `PDF_CONCURRENCY` | Anti-abuso y límite de Chromium (hosts compartidos) |
| `SMTP_*` | F3: enlace `/c/` y códigos `/me`. F1: opcional para `OPS_ALERT_EMAIL`. F1/F2 sin SMTP: el editor copia el permalink. |
| `DEFAULT_COUNTRY_CODE` | País por defecto en formularios admin |

### 3.4. Open Badges

| Parámetro | osm.lat | AC3 |
|-----------|---------|-----|
| Issuer name | `SITE_NAME` | No aplica (`BADGES_ENABLED=false`) |
| Badges `event_role` | Sí | No |
| Badges `osm_activity` | **Sí** (catálogo F3) | **No** (`/osm` y `/me` responden 404) |
| Import awardees CSV | Sí | No |
| Jobs API OSM | Sí | No |
| SMTP envío link certificado | F3 | F3 |
| Config legal web | No | Sí (admin) |

---

## 4. Qué NO cambia entre instancias

- Historias de usuario y reglas de negocio.
- Modelo de datos (mismas tablas).
- Formatos permalink `/c/{slug}` y `/b/{slug}`.
- Badge `event_role` en ambas instancias.
- Soporte multi-rol, pregenerados, editor visual.
- Reglas de sede única e identificación por país.
- API (mismos contratos; distinto base URL).
- Atribución de software (`SOFTWARE_*`, `/about`, bloque `software` en health) — misma política en todas ([§10](#10-atribución-del-software-multi-instancia)).

**Sí cambia:** badges `osm_activity` solo osm.lat (inicialmente).

---

## 5. Identificación por país (configuración compartida)

El **catálogo** `country_identity_config` y el de **roles** se cargan desde **YAML versionado** en el repo (`docs/anexos/seed/`), aplicado en `prisma/seed.ts` en cada instancia.

**v1.0:** no hay pantalla ni API admin para editar estos catálogos. Añadir México, Argentina u otro rol = editar YAML + redeploy/seed. “Extensible a LATAM” es ese patrón, no una UI. (No confundir con “hot-reload sin despliegue”.)

Colombia inicial (estructura real del anexo):

```yaml
country_code: CO
document_types:
  - code: CC
    label: Cédula de ciudadanía
    normalize: digits
    validation_regex: "^[0-9]{6,10}$"
    display_order: 1
  - code: CE
    label: Cédula de extranjería
    normalize: digits
    validation_regex: "^[0-9]{6,10}$"
    display_order: 2
  - code: TI
    label: Tarjeta de identidad
    normalize: digits
    validation_regex: "^[0-9]{10,11}$"
    display_order: 3
```

Archivo canónico: [`docs/anexos/seed/country-identity-co.yaml`](./anexos/seed/country-identity-co.yaml). `normalize` es **por tipo** (`digits` \| `alnum` \| `raw`), no un `if` de país en código. Añadir México, Argentina o un `PASSPORT` = nuevo YAML + seed + redeploy.

| Recurso | Aislamiento |
|---------|-------------|
| Fondos de plantilla | Storage por instancia |
| Certificados pregenerados | Storage por instancia |
| Firmas legales AC3 | Solo bucket AC3 |

No compartir storage entre instancias.

---

## 7. Administradores y autenticación OSM

- **Panel (admin/editor):** usuarios **distintos** en cada instancia (`admin_users`). Login OAuth OSM → cookie `cert_session` + `admin_sessions`. Sin cuenta OSM no se puede ser editor ni admin. Bootstrap: `SEED_ADMIN_OSM_USERNAMES` / `SEED_ADMIN_OSM_IDS`.
- **Mapper público (HU-10.5, solo osm.lat F3):** mismo client OAuth OSM, **otro redirect** (`OSM_OAUTH_PUBLIC_REDIRECT_URI`). Cookie `cert_mapper_session` + `mapper_sessions`. **No** crea fila en `admin_users` ni da acceso al panel.
- Un admin de osm.lat **no** accede a AC3.
- Cada instancia registra su propia OAuth app OSM (en osm.lat: registrar **ambos** redirect URI).

---

## 8. Checklist despliegue por instancia

| Paso | osm.lat | AC3 |
|------|---------|-----|
| Servidor provisionado | Comunitario osm.lat | Institucional ac3.org.co |
| Docker + Compose instalado | ✓ | ✓ |
| TLS (Let's Encrypt) | ✓ | ✓ |
| Provisionar BD | ✓ | ✓ |
| Configurar ENV | ✓ | ✓ + legal |
| Registrar OAuth app OSM + `OSM_OAUTH_*` | ✓ (admin + **public** redirect) | ✓ (solo admin) |
| `SEED_ADMIN_OSM_USERNAMES` (y/o ids) | ✓ | ✓ |
| Subir assets marca | ✓ | ✓ |
| Seed country_identity CO | ✓ | ✓ |
| Primer login OAuth del admin seed | ✓ | ✓ |
| Evento piloto | ✓ | ✓ |
| Probar permalink + búsqueda | ✓ | ✓ |
| Probar PDF con bloque legal | N/A | ✓ |
| DNS | certificados.osm.lat | certificados.ac3.org.co |

---

## 9. Tercera instancia (u otras)

Patrón ya soportado por el diseño multi-instancia; **no** forma parte del despliegue v1.0 (solo osm.lat y AC3). Catálogo: [01 §11](./01-vision-y-alcance.md#11-evolución-futura-post-v10).

Mismo patrón: nuevo despliegue + ENV + BD + DNS. Sin cambios en el núcleo de la aplicación.

---

## 10. Atribución del software (multi-instancia)

Separar siempre **emisor** (quién acredita) de **software** (qué lo genera). El branding e Issuer Open Badges son de la instancia; el crédito al código es secundario y no se mezcla con la credencial.

### 10.1. Principio

| Capa | Quién “habla” | Atribución al software |
|------|---------------|------------------------|
| PDF del certificado, datos legales, Issuer / Assertion OB | La instancia (osm.lat / AC3) | **No** |
| UI pública (búsqueda, footer, `/about`, `/privacy`, pie de `/c/` y `/b/`) | Instancia + crédito discreto | **Sí** |
| Metadatos técnicos (`/health`, OpenAPI) | Máquina | **Sí**, sin ensuciar el JSON de la credencial |

### 10.2. Nombre y enlace

| Concepto | Valor | Notas |
|----------|-------|-------|
| Nombre de producto (software) | `SOFTWARE_NAME` (default `certificados`) | Distinto de `SITE_NAME` (marca de la instancia) |
| Origen del código | `SOFTWARE_REPO_URL` | **Siempre** el repositorio GitHub, nunca la URL de otra instancia |
| Activar crédito en UI | `SOFTWARE_CREDIT_ENABLED` (default `true`) | Una instancia puede desactivarlo si lo necesita |

Repo canónico: https://github.com/OSMLatam/certificados

### 10.3. Dónde sí

| Superficie | Qué mostrar |
|------------|-------------|
| Footer global | `SITE_FOOTER_TEXT` (organización) **+** línea de crédito de software (si `SOFTWARE_CREDIT_ENABLED`) |
| Búsqueda pública | Misma línea de crédito al pie |
| Permalinks `/c/{slug}`, `/b/{slug}` | Crédito **muy abajo**, tras el contenido de verificación; no en el bloque principal del certificado/badge |
| Página `/about` | Nombre del software, repo, licencia MIT, y que esta URL es un despliegue independiente |
| `GET /health` (y opcionalmente `/ready`) | Objeto `software` + `instance` (ver [10 §8](./10-diseno-codigo-y-anexos.md#8-health-checks-y-observabilidad)) |
| OpenAPI `info` | `title` / `license` / enlace al repo |

Ejemplo de línea de UI (default sugerido):

> Software libre — [certificados](https://github.com/OSMLatam/certificados) (MIT)

### 10.4. Dónde no

| Superficie | Motivo |
|------------|--------|
| Contenido del PDF | Documento del emisor; un “generado con…” rivaliza con marca/NIT/firma |
| Cuerpo del Issuer o Assertion Open Badges | El estándar espera issuer = organización; campos inventados rompen interoperabilidad |
| Enlace a otra instancia como “home del software” | Confunde operador con producto; el origen es el repo |

Extensiones OB para `generator`: fuera de v1.0 (evolución futura si hace falta).

### 10.5. Variables de entorno

| Variable | Default | Descripción |
|----------|---------|-------------|
| `SOFTWARE_NAME` | `certificados` | Nombre del producto (no de la instancia) |
| `SOFTWARE_REPO_URL` | `https://github.com/OSMLatam/certificados` | Enlace canónico al código |
| `SOFTWARE_CREDIT_ENABLED` | `true` | Mostrar crédito en UI pública |
| `SOFTWARE_CREDIT_TEXT` | *(derivado)* | Texto opcional; si vacío, la UI compone desde nombre + repo |

La **versión** del software sale del build (`package.json` / imagen), no de ENV de instancia.

### 10.6. Relación con branding (HU-8.1)

- `SITE_*` = identidad de **esta** instancia.
- `SOFTWARE_*` = identidad del **código**, igual (salvo desactivar crédito) en osm.lat, AC3 y futuras instancias.
