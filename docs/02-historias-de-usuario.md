# Historias de usuario

**Versión:** 1.0  
**Fecha:** 2026-06-06  
**Alcance:** Ambas instancias (osm.lat y AC3).  
**Implementación:** ver matriz HU → fase en [09-plan-de-implementacion.md](./09-plan-de-implementacion.md#8-matriz-hu--fase-de-implementación).

**Convención:**

- **Prioridad:** Must (M), Should (S), Could (C)
- **Instancia:** `Ambas` salvo indicación contraria

---

## Roles del sistema

| Rol | Descripción |
|-----|-------------|
| **Participante** | Persona con certificado(s); no requiere cuenta en el panel |
| **Editor** | Opera la instancia: eventos, participantes, plantillas, certificados, badges (según instancia), envío de enlaces |
| **Admin** | **Hereda** todo lo de editor + gestión de usuarios del panel (HU-7.4) + audit log |
| **Verificador externo** | Cualquiera con el permalink (LinkedIn, empleador) |

**Roles de participación en eventos** (no confundir con roles del sistema):  
`asistente`, `ponente`, `tallerista`, `voluntario`, `organizador` (+ extensibles por configuración).

Un participante puede tener **varios** de estos roles en el **mismo evento**; cada uno genera un certificado (`/c/`) y un **badge de evento** (`/b/`) vinculado.

**Mapper OSM** (sin evento): badges de actividad identificados por **`osm_id`** (inmutable); `osm_username` es solo nombre de visualización actual. Solo instancia **osm.lat**.

### Matriz RBAC (panel)

| Acción | Editor | Admin |
|--------|--------|-------|
| Eventos, sedes, participantes, plantillas, CSV, pregenerados | Sí | Sí (hereda) |
| Soft-delete evento | Solo si es **creador** del evento | Sí |
| Revocar certificado / badge | Sí | Sí |
| Reintentar emisión (`failed` → `pending`) | Sí | Sí |
| Badges actividad OSM (osm.lat) | Sí | Sí |
| Enviar email con link de certificado | Sí | Sí |
| Config legal AC3 (pantalla instancia) | No | Sí |
| Dashboard (conteos) | Sí | Sí |
| Audit log | No | Sí |
| Gestión usuarios (`admin`/`editor`) | No | Sí |

**Soft-delete:** el evento deja de listarse (`deleted_at`); **restore solo vía SQL** (`UPDATE … SET deleted_at = NULL`) — sin endpoint ni pantalla (poca frecuencia). Los permalinks `/c/{slug}` y `/b/{slug}` **siguen sirviendo**. **Evolución futura:** borrado de eventos `active` antiguos solo tras confirmación de un segundo editor.

**Emisión de certificados:** solo **lazy** vía metadata `GET /api/v1/public/certificates/{slug}` (no crawlers); `/file` en `pending` o `failed` → 409. Tras `PDF_MAX_ISSUE_ATTEMPTS` fallos → `failed` (sin relanzar Chromium). **Decisión cerrada:** no hay emisión forzada, ZIP de PDFs del evento ni impresión desde el panel. Papel el mismo día = pregenerados fuera del sistema. Ver [07 §3.2](./07-estados-y-ciclo-de-vida.md#32-emisión-masiva-e-impresión--decisión-cerrada).

### Privacidad pública (reglas fijas v1.0)

| Recurso | Descubrimiento | Acceso |
|---------|----------------|--------|
| Badge actividad OSM | Público por `osm_id` / username | `/b/{slug}`, búsqueda OSM |
| Badge de evento | No por username | `/b/{slug}` si se conoce el slug |
| Certificado | No listado público | Permalink `/c/{slug}` o búsqueda por email/documento |

Preferencias “hacer público/privado mi perfil” = [evolución futura](./01-vision-y-alcance.md#11-evolución-futura-post-v10).

### Datos mínimos del participante

| Instancia | Obligatorio |
|-----------|-------------|
| **osm.lat** | `full_name` + `email` (documento opcional) |
| **AC3** | `full_name` + `email` + país + tipo + número de documento |

**Email:** obligatorio y **único por evento** (una persona = un email). Alta/CSV/pregenerados: email ya existente en el evento → **rechazar** (salvo nuevo rol de la misma persona). Normalizar `trim` + `lower` al guardar. Ver [03 §4.3](./03-modelo-de-datos.md).

**Tratamiento de datos (decisión cerrada, v1.0):** el alta suele venir de **otra plataforma de registro** (el consentimiento inicial no se captura aquí). Este sistema **sí trata** los datos que almacena y publica (nombre, email, documento, PDF, permalink). Cada instancia es responsable de su despliegue. v1.0 = aviso público + canal ARCO + acción admin de supresión; **no** hay portal de auto-baja del titular. Detalle: [HU-8.3](#hu-83--aviso-de-privacidad), [HU-8.4](#hu-84--supresión-y-rectificación-arco-ops), [11](./11-manuales-ops-y-usuario.md).

---

## Épica 1 — Permalink y consulta pública

### HU-1.1 — Obtener certificado mediante permalink

**Como** participante,  
**quiero** acceder a una URL permanente de mi certificado,  
**para** compartirla en LinkedIn, CV o correo sin volver a buscar en formularios.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Cada certificado tiene slug único e inmutable (ej. `/c/{slug}`).
2. La URL resuelve a vista pública del certificado y opción de descarga PDF/imagen.
3. Si el certificado fue revocado, la URL indica estado inválido sin exponer datos sensibles extra.
4. La URL es la misma en todas las consultas posteriores.
5. Metadatos Open Graph permiten preview en LinkedIn.

---

### HU-1.2 — Buscar todas mis credenciales por identificación

**Como** participante que olvidó el año o el nombre exacto del evento (ej. “participé en un FLISoL pero no recuerdo cuándo”),  
**quiero** ingresar solo mi **correo** o mi **documento (tipo + número)** y ver **todo** lo asociado a mí,  
**para** recuperar permalinks de certificados y badges sin adivinar filtros.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Formulario público **mínimo**: identificador obligatorio — **correo** **o** (**país** + tipo de documento + número). País obligatorio cuando se busca por documento.
2. **No** se pide año, evento ni sede para buscar.
3. Resultado: lista unificada de credenciales del titular:
   - Certificados `/c/{slug}` (evento, rol, fecha, estado). Un `revoked` se muestra marcado «Revocado», o «Reemplazado por» con enlace al certificado nuevo si tiene `replaced_by_certificate_id`. `data_erasure` no aparece.
   - Badges `/b/{slug}` (logro, fecha, estado). La búsqueda **por correo** incluye las insignias OSM del perfil vinculado a ese correo. La búsqueda por documento no.
4. Varios roles en el mismo evento → varias filas.
5. Varios eventos/años → todos en la misma respuesta.
6. Si no hay coincidencias: **mensaje genérico** (“No encontramos credenciales con esos datos”); no confirmar si el documento existe en el sistema.
7. **Rate limiting** en búsqueda (Must, Fase 1). Captcha/Turnstile ante abuso persistente (Should, Fase 3). Ver [10 §10](./10-diseno-codigo-y-anexos.md#10-seguridad-abuso-y-protección-de-carga).
8. Número de documento: normalizar con la **misma** función que el alta (`country_identity_config.normalize`: `digits` \| `alnum` \| `raw`) antes de comparar. Ver [03 §3.2](./03-modelo-de-datos.md).

**Ejemplo de uso:**

> Yo participé en un FLISoL pero no me acuerdo el año. Mi cédula es CC 1234567890.  
> → El sistema muestra: FLISoL Bogotá 2024 (asistente), Mapathon 2026 (voluntario), badge “100 changesets” (si aplica).

---

### HU-1.2b — Prohibir consultas que expongan datos de terceros

**Como** responsable del sistema,  
**quiero** que **nunca** se listen asistentes de un evento sin identificación del titular,  
**para** evitar extracción masiva de datos personales.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. **No existe** búsqueda pública por evento, año o sede solos.
2. Toda consulta pública exige **correo** o **documento (tipo + número)** del titular (badges OSM: **OSM id** — ver HU-10.4).
3. El panel admin sí puede listar participantes por evento (autenticado).
4. API pública sin credencial de titular no devuelve listados de personas.
5. Permalinks y búsqueda tienen rate limit; no hay sitemap que enumere slugs (protección de scraping y de carga del servidor).

---

### HU-1.3 — Validación pública de autenticidad

**Como** verificador externo (ej. empleador),  
**quiero** abrir el permalink y confirmar que el certificado es auténtico,  
**para** confiar en la participación declarada.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. La página del permalink muestra: nombre, evento, rol, **fecha del evento**, emisor (instancia). En AC3 `issued`, además folio, ciudad y **fecha de expedición** (`issued_at`).
2. Indicador claro: **válido** / **pendiente** / **no generado** (`failed`) / **revocado** / **no encontrado**.
3. Instancia AC3 muestra datos institucionales (NIT, razón social, **folio**, ciudad/fecha de expedición, firmantes, **disclaimer**) en la página `/c/` vía `legal_snapshot` de **todos** los certificados `issued` de esa instancia (`generated` y `pregenerated`). El archivo pregenerado no se reescribe. En `pending`/`failed` no hay bloque legal estructurado (aún no hay snapshot; no se usa `instance_legal` vigente).
4. API de verificación JSON disponible (`GET /api/v1/verify/c/{slug}` y, en Fase 2+, `/b/{slug}`). En `failed`: `{ valid: false, reason: "failed" }`.
5. Certificado **`issued`:** `/c/` y metadata (F1) y `GET /api/v1/verify/c/{slug}` (F2) muestran `checksum_sha256` (hex, 64) e `issued_at`. El hash **no** va pintado en el PDF. Texto de la página: la validez se comprueba en el sitio oficial; el hash sirve para contrastar el archivo descargado. No se afirma “firma digital” ni “infalsificable” ([10 §10.2](./10-diseno-codigo-y-anexos.md#102-modelo-de-autenticidad-decisión-cerrada)).
6. `pending`/`failed`/`revoked`: sin hash de un PDF válido (o `null` en API). `revoked`: `valid: false`.
7. **Sin verificación en lote en v1.0:** un slug por request. Mismo rate limit que `/c/` (60/min/IP, `429` + `Retry-After`). No hay `POST /verify/batch` ni API key de empleador. Un humano abre permalinks de uno en uno; un script de ~200 debe respetar `Retry-After` (varios minutos). Listar slugs ajenos sigue prohibido (HU-1.2b). Post-v1.0: [01 §11](./01-vision-y-alcance.md#11-evolución-futura-post-v10).

---

### HU-1.4 — Certificado generado con datos correctos

**Como** participante,  
**quiero** que el documento refleje mi nombre, rol, evento, sede (si aplica), actividad/charla y **fecha del evento**,  
**para** que sea fiel a mi participación.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Renderizado desde plantilla del evento/rol o desde archivo pregenerado.
2. Tildes, eñes y caracteres especiales correctos.
3. El permalink incluye el mismo contenido en cada acceso.
4. `event_date` / `venue_name` describen la **actividad**. En AC3, la fecha de **expedición** del pie legal es otro token (`legal.issue_date` ← `issued_at`; [08 §2.6](./08-datos-legales-ac3-plantilla.md)).

---

### HU-1.5 — Certificado con respaldo institucional AC3

**Como** participante de un evento en la instancia AC3,  
**quiero** un certificado que muestre los datos legales de AC3 (razón social, NIT, representante, folio, firmantes, ciudad y fecha de expedición, disclaimer de participación),  
**para** contar con un documento de mayor peso formal.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |
| Instancia | AC3 |

**Criterios de aceptación (negocio):**

1. Las plantillas AC3 incluyen capas `legal.*` en el editor visual (ver HU-3.1 y [08-datos-legales-ac3-plantilla.md](./08-datos-legales-ac3-plantilla.md)).
2. Los **valores** (NIT, razón social, ciudad de expedición, disclaimer, firmantes, etc.) vienen de **config de instancia** (HU-8.2), no se reescriben por evento ni por participante. El **folio** es consecutivo global ([08 §2.4](./08-datos-legales-ac3-plantilla.md)). Los **firmantes** son N slots 1..8 ([08 §2.5](./08-datos-legales-ac3-plantilla.md)). La **fecha de expedición** es `issued_at`, distinta de `event_date` ([08 §2.6](./08-datos-legales-ac3-plantilla.md)). El **disclaimer** es texto de instancia ([08 §2.7](./08-datos-legales-ac3-plantilla.md)).
3. osm.lat no ofrece capas `legal.*`.
4. Un certificado **pregenerado** AC3 lleva el legal en el archivo subido; la página `/c/` muestra NIT/razón social/firmantes/ciudad, fecha de expedición y disclaimer vía `legal_snapshot` tomado al `issued` (sin re-render).

**Nota técnica:** no hay subsistema “legal” aparte; es render de capas de plantilla + config AC3.

---

### HU-1.6 — Accesibilidad de las superficies web

**Como** titular, verificador o editor con teclado o lector de pantalla,  
**quiero** usar búsqueda, permalinks y el panel de formularios sin depender solo del ratón ni del color,  
**para** consultar y operar la instancia en igualdad de condiciones.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |
| Fase | 1 |

**Criterios de aceptación:**

1. **Nivel:** [WCAG 2.2](https://www.w3.org/TR/WCAG22/) **nivel AA** en las superficies HTML de esta HU. Elegir shadcn/ui **no** cumple esto por sí solo: hay que verificar (labels, foco, contraste, errores).
2. **Público (Must F1, se amplía en F2/F3 con `/b/` y `/me`):** `/`, `/c/{slug}`, `/privacy`, `/about` (y `/help` si existe). `lang="es"` en el documento. Enlace “Saltar al contenido”. Foco visible. Formularios: cada control tiene `<label>` (o `aria-labelledby`); errores asociados al campo (`aria-describedby` / `role="alert"`). Logo: `alt` = nombre de instancia (o vacío si es decorativo junto a texto visible).
3. **`/c/` y búsqueda:** el estado (`válido` / `pendiente` / `no generado` / `revocado`) no se comunica **solo** con color. La página `/c/` de un `issued` expone en HTML (no solo en el PDF) nombre, evento, rol, fechas relevantes, hash y enlace de descarga — un lector de pantalla no debe depender del canvas del certificado.
4. **Contraste:** texto normal ≥ **4,5:1**. Colores de marca (`SITE_*`) que no lo cumplan son defecto de despliegue: el runbook lo exige; el código no introduce texto gris sobre gris.
5. **Panel admin (Must F1):** login, listados, altas, CSV, ficha de evento, usuarios, audit log: mismas reglas de formulario/foco/contraste. Atajos de teclado que no pisen el lector.
6. **Excepción documentada — editor Konva (HU-3.1):** el **lienzo** de arrastrar capas no es AA completo en v1.0 (herramienta de diseño). Sí: paleta y campos fuera del canvas accesibles; `Escape` sale del lienzo; no se exige pintar capas solo con teclado. PDF/UA (PDF etiquetado) **fuera de v1.0**.
7. **Pruebas:** axe (o equivalente) en `/` y `/c/` sin violaciones **serious/critical**; recorrido de teclado del formulario de búsqueda (Tab, Enter, error visible). Sin auditoría legal de tercera parte exigida en v1.0.

---

## Épica 2 — Múltiples roles por participante

### HU-2.1 — Asignar varios roles a una persona en un evento

**Como** editor,  
**quiero** registrar que una persona fue asistente y voluntario (u otros roles combinados) en el mismo evento,  
**para** emitir un certificado por cada rol.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Un participante (identificado por documento o correo) puede tener N registros de rol en un evento.
2. Cada rol genera un certificado con permalink propio.
3. No se duplica el mismo rol dos veces para la misma persona en el mismo evento.
4. Carga CSV soporta múltiples filas para la misma persona con distinto rol.

---

### HU-2.2 — Plantilla distinta por rol (opcional)

**Como** editor,  
**quiero** asociar plantillas diferentes según el rol (ej. ponente vs asistente),  
**para** que el diseño del certificado corresponda al tipo de participación.

| Campo | Valor |
|-------|-------|
| Prioridad | Should |

**Criterios de aceptación:**

1. Plantilla **default** del evento: fila con `role_code` NULL; `events.default_template_id` apunta a ella.
2. Override opcional: como máximo **una** plantilla por `role_code` (`UNIQUE (event_id, role_code)`).
3. Al crear certificado `pending` (`generated`), se resuelve y **fija** `certificates.template_id` (override del rol si existe; si no, default). **Sin override ni default → 400** (no se crea el certificado). Cambiar plantillas después no mueve los `pending`/`failed` ya creados; sí se puede corregir el layout de esa plantilla y reintentar.
4. Editor visual compartido para todas las plantillas.

---

## Épica 3 — Plantillas visuales

### HU-3.1 — Diseñar plantilla con editor visual

**Como** editor,  
**quiero** subir una imagen de fondo y arrastrar/posicionar campos de texto sobre ella,  
**para** definir el diseño sin editar JSON ni calcular coordenadas manualmente.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Interfaz WYSIWYG: fondo + capas de texto/QR alineables.
2. Campos disponibles en paleta — tokens canónicos ([04 §5](./04-flujos-funcionales.md)):
   - `full_name`, `document`, `role_label`, `activity_title`, `event_name`, `venue_name`, `event_date`, `certificate_slug`, `permalink_qr`.
   - **Instancia AC3 only:** `legal.entity_name`, `legal.nit`, `legal.representative`, `legal.folio`, `legal.issue_city`, `legal.issue_date`, `legal.disclaimer`, `legal.signer.{n}.name`, `legal.signer.{n}.title`, `legal.signer.{n}.signature` (n = 1..8; ver [08](./08-datos-legales-ac3-plantilla.md)).
3. Vista previa con datos de ejemplo; en AC3 la preview de capas `legal.*` usa config real de instancia. `legal.folio` y `legal.issue_date` en preview muestran “—” (no consumen folio ni fijan `issued_at`).
4. El sistema persiste posiciones en `layout` JSONB; validación contra el catálogo de tokens en `packages/shared`.
5. No se requiere que el usuario edite JSON crudo.
6. Accesibilidad del **lienzo:** excepción HU-1.6 (no AA completo). Paleta y controles fuera del canvas sí cumplen AA.

---

### HU-3.2 — Previsualizar certificado antes de publicar evento

**Como** editor,  
**quiero** generar una vista previa con un participante ficticio,  
**para** validar el diseño antes de abrir la consulta pública.

| Campo | Valor |
|-------|-------|
| Prioridad | Should |

**Criterios de aceptación:**

1. Botón "Vista previa" en el editor de plantilla.
2. Render idéntico al certificado real.

---

## Épica 4 — Certificados pregenerados

### HU-4.1 — Subir certificado ya generado como imagen

**Como** editor,  
**quiero** cargar un PNG/JPG/PDF existente para un participante y rol,  
**para** archivar eventos pasados sin recrear plantillas.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Modo de certificado: `generated` | `pregenerated` (valores en inglés en BD/API; UI en español: «generado» / «pregenerado»).
2. En modo `pregenerated`, se almacena el archivo subido y se expone permalink.
3. El permalink sirve el archivo almacenado (sin re-renderizar desde plantilla).
4. **Carga individual** (un archivo por certificado) para correcciones puntuales.
5. **Carga masiva:** hoja **CSV** (delimitador fijo `;`, UTF-8) + ZIP de archivos; validación de **todo el lote** antes de escribir; si hay error, no se importa nada (informe de fallos). Límite del lote **100 MB**. Imports **incrementales** al mismo evento; rechazar duplicados ya existentes (mismo email + rol) y emails conflictivos. **v1.0 no importa ODS nativo**. **CSV ↔ ZIP biyectivo:** falta de archivo, archivo sobrante, basename con `/` o `..`, o `role` ∉ `allowed_roles` → falla el lote (ver [03 §10](./03-modelo-de-datos.md)).
6. **Plantilla descargable** desde el panel (CSV UTF-8 `;`): encabezados + filas de ejemplo; el editor la completa (`filename` = basename que debe coincidir 1:1 con el ZIP) y la sube con los archivos. Sin helper de escritorio en v1.0.
7. La edición masiva de metadatos se hace en LibreOffice/Excel (export CSV); el panel solo ofrece la plantilla, valida e importa.
8. Import sheet+ZIP **aceptado** escribe `audit_log` `pregenerated_import` (lote rechazado: 0 filas de audit).

---

### HU-4.2 — Evento solo con certificados pregenerados

**Como** editor,  
**quiero** crear un evento configurado solo para archivos pregenerados, sin plantilla dinámica,  
**para** centralizar certificados ya diseñados como imágenes o PDF.

| Campo | Valor |
|-------|-------|
| Prioridad | Should |

**Criterios de aceptación:**

1. Flag en evento: `pregenerated_only`.
2. No exige plantilla visual; solo upload de archivos + metadatos mínimos.
3. `draft` → `active` **sí** se permite sin `default_template_id` (excepción a la precondición de HU-5.1).

---

## Épica 5 — Eventos, sedes e identificación

### HU-5.1 — Crear y configurar evento

**Como** editor,  
**quiero** crear un evento con nombre, fechas, país, roles permitidos y estado `draft` o `active`,  
**para** habilitar emisión de certificados.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Campos: nombre, año, fecha(s), país (para reglas de identificación), roles habilitados, estado (`draft` | `active`).
2. Eventos `draft` no aparecen en búsqueda pública. Eventos `active` sí, **incluso si la fecha del evento ya pasó**.
3. Permalinks `/c/{slug}` y `/b/{slug}` **sí resuelven** (y pueden emitir) aunque el evento esté o haya estado siempre en `draft` — útil para probar antes de publicar. Soft-delete / desactivar: misma política de permalinks vivos.
4. Un evento puede tener cero, una o muchas sedes.
5. **Precondición de activación (Must):** un evento con `pregenerated_only = false` **no** pasa a `active` (ni se crea ya `active`) sin `default_template_id`. HTTP 400. Flujo: crear en `draft` → plantilla default → publicar. Ver [07 §2](./07-estados-y-ciclo-de-vida.md).

---

### HU-5.2 — Sede única en registro admin (no en búsqueda pública)

**Como** editor de un evento con una sola sede,  
**quiero** que el sistema asigne esa sede automáticamente al cargar participantes,  
**para** no repetir un dato obvio en CSV y formularios admin.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Si el evento tiene **exactamente una sede**, los formularios admin y CSV la infieren (columna `venue_code` opcional).
2. La **búsqueda pública** (HU-1.2) no pregunta por sede; el dato de sede aparece solo en el resultado.
3. Si hay 0 sedes, el evento es global/virtual sin sede en datos.

---

### HU-5.3 — Identificación con tipo de documento (Colombia y otros)

**Como** editor,  
**quiero** registrar participantes con tipo y número de documento según el país,  
**para** soportar CC, CE, TI en Colombia y otros esquemas en LATAM.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Colombia: tipos `CC`, `CE`, `TI` + número (`normalize: digits` en el seed).
2. Configuración por país define tipos válidos, etiquetas, **`normalize`** (`digits` \| `alnum` \| `raw`) y `validation_regex` (**seed YAML** en el repo + redeploy; sin pantalla admin en v1.0 — ver [05](./05-personalizacion-multi-instancia.md)). Añadir un pasaporte alfanumérico = fila YAML, no cambio de código.
3. Búsqueda pública por documento solicita **país + tipo + número**; el número se normaliza con la estrategia de ese tipo antes de buscar ([03 §3.2](./03-modelo-de-datos.md)).
4. Correo electrónico sigue siendo identificador alternativo válido.
5. Al alta/CSV: normalizar `doc_number` según `normalize` y validar regex **después** de normalizar.

---

### HU-5.4 — Gestionar sedes (cuando aplica)

**Como** editor,  
**quiero** definir sedes de un evento (ciudad, virtual, país),  
**para** eventos multi-sede o diferenciar modalidades en el texto del certificado.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Sede opcional según evento (0 / 1 / N).
2. Nombre descriptivo y código interno corto.
3. Fecha específica opcional por sede.
4. La sede es **metadato de contexto** (PDF, resultado de búsqueda); **no** forma parte de la identidad del certificado (UNIQUE = participante + rol).

---

## Épica 6 — Carga de participantes

### HU-6.1 — Alta individual con uno o más roles

**Como** editor,  
**quiero** registrar un participante y seleccionar uno o varios roles,  
**para** crear sus certificados en estado inicial **`pending`**.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Datos mínimos según instancia (ver tabla al inicio): osm.lat → nombre + email; AC3 → nombre + email + identificación. Email único por evento (rechazar duplicado).
2. Selección múltiple de roles (**solo** los de `events.allowed_roles`; un rol fuera de esa lista o del catálogo → **400**).
3. Campo actividad/charla opcional (ponente, tallerista).
4. Por cada rol: se crea un `certificate` en estado **`pending`** con slug `/c/` reservado. En modo `generated`, si no hay plantilla de rol ni default → **400** (no se crea).
5. Badge `event_role` asociado en **`pending`** hasta que el certificado pase a **`issued`** (ver [07-estados-y-ciclo-de-vida.md](./07-estados-y-ciclo-de-vida.md)). Si el certificado queda `failed`, el badge sigue `pending`.
6. **Email del enlace (Fase 3):** `POST /api/v1/admin/certificates/{id}/send-link` (editor/admin). Cuerpo: solo permalink `/c/{slug}` + nombre de instancia; From dedicado. **Reenviar = el mismo POST.** Tope: 1 envío por certificado cada **15 min**; **50**/hora por instancia (reputación SMTP). En F1/F2 el editor copia el permalink. **Sin** webhook de rebotes en v1.0: un bounce se ve en logs del proveedor; el editor corrige el email si el cert está `pending`/`failed`, o revoca + alta nueva si `issued`. No se marca el correo como inválido en automático. Códigos `/me` (HU-10.5): pedir uno nuevo invalida el anterior (ya especificado).

**Estados y flujo:** ver documento [07 — Estados y ciclo de vida](./07-estados-y-ciclo-de-vida.md).

---

### HU-6.2 — Importación masiva CSV

**Como** editor,  
**quiero** importar participantes y roles desde CSV,  
**para** cargar listas de asistencia rápidamente.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. UTF-8; delimitador fijo **`;`** (sin configurar por archivo ni ENV).
2. Columnas mínimas según instancia: siempre `full_name`, `email`, `role`; AC3 además país + tipo + número de documento.
3. Múltiples filas con mismo email (y evento) y distinto rol → múltiples certificados (misma persona).
4. **Email duplicado** (mismo evento + mismo email + mismo rol, o email ya en BD con datos conflictivos) → **rechazar**. Cada persona tiene su propio email.
5. **Validación atómica del archivo:** validar **todas** las filas antes de escribir; si hay cualquier error → **no se importa ninguna** fila; devolver informe de fallos. Si el lote es válido completo → escribir todo. Imports **incrementales** posteriores al mismo evento (altas nuevas); rechazar filas que dupliquen certificado ya existente (mismo email + rol). **Fila `generated` sin plantilla de rol ni default del evento:** error de validación (y, por atomicidad, falla el lote). **`role` ∉ `allowed_roles`:** error de fila; falla el lote.
6. Botón **Descargar plantilla** (CSV con columnas de la instancia + filas de ejemplo); el editor la completa en Excel/LibreOffice y la reimporta como CSV. La columna `acepta_contacto` es opcional (`si` o `no`). Si no viene, no se guarda permiso de contacto. `si` lo guarda al importar el lote. `no` o una celda vacía no lo dan y tampoco lo retiran.
7. Lote CSV **aceptado** escribe `audit_log` `participant_csv_import` (lote rechazado: 0 filas de audit).

---

### HU-6.3 — Buscar participantes en el panel

**Como** editor o admin,  
**quiero** buscar a una persona en todos los eventos aunque solo sepa parte del nombre,  
**para** responder cuando alguien escribe que no encuentra su certificado o no recuerda con qué correo quedó.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. `GET /api/v1/admin/participants/search`. Lo usan los mismos roles que ven los participantes de un evento (admin y editor).
2. `q` tiene de 2 a 100 caracteres. Filtros opcionales: `eventId`, `roleCode` y estado del certificado. `page` y `pageSize` (máximo 50).
3. Por defecto busca solo eventos no retirados (`events.deleted_at` nulo). Con `includeWithdrawn=true` incluye también los retirados. No incluye participantes con `erased_at`.
4. Un resultado coincide si se cumple **cualquiera** de estas condiciones: todas las palabras de `q` aparecen en el nombre, en cualquier orden y sin importar mayúsculas ni tildes; `q` es parte del correo; el documento, ya sin puntos, espacios ni guiones, es igual o prefijo del número guardado; el slug es exacto, aunque `q` sea la URL de `/c/` o `/b/`; en AC3, `q` es un entero y coincide con `certificates.folio`.
5. La respuesta trae, por persona: id, nombre, evento (id, nombre, fecha y `withdrawn`), sede, correo, documento (país, tipo y número) y certificados (rol, actividad, estado, slug, `badgeSlug` y, en AC3, folio). Una persona con varios certificados es un solo ítem.
6. El admin ve correo y documento completos. El editor ve el correo como `an***@gmail.com` y el documento como en la página pública (`CC ******0010`).
7. Cada búsqueda escribe `audit_log` `participant_search` con `q`, los filtros, `includeWithdrawn` y el número de resultados. No guarda las filas encontradas.
8. Como máximo 60 búsquedas por minuto por usuario del panel.
9. Pantalla `/admin/participants`, enlazada junto a Eventos. Campo con etiqueta, botón Buscar (también con Enter), filtros de evento y estado, casilla «Incluir eventos retirados» desmarcada, tabla con encabezados y el conteo en `role="status"`. El selector de evento lista solo los activos; con la casilla, también los retirados, marcados «(retirado)». Si el evento está retirado, la columna Evento dice «(retirado)». Con varios certificados, el nombre, el correo y el documento van solo en la primera fila.
10. Sin resultados: «No se encontró a nadie con ese dato. Prueba con otra parte del nombre o con el documento.» Con menos de 2 caracteres: «Escribe al menos 2 letras.»
11. Debajo del buscador se recuerda que el correo no se dice por chat ni por teléfono: se manda el enlace del certificado al contacto que ya tenemos, o se pide buscar con el documento.

---

## Épica 7 — Administración del sistema

### HU-7.1 — Autenticación admin vía OAuth OSM

**Como** administrador o editor,  
**quiero** iniciar sesión en el panel de mi instancia con mi cuenta OpenStreetMap,  
**para** gestionar solo los datos de esa instancia sin contraseñas locales.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Login exclusivo mediante OAuth de openstreetmap.org (sin usuario/contraseña locales).
2. **Scopes OAuth:** solo los mínimos para leer identidad (`osm_id`, `display_name`) — p. ej. `read_prefs`. **Sin** scopes de escritura en OSM; roles y datos del panel viven solo en esta BD.
3. Sesiones aisladas por instancia (cookie de sesión propia); un admin de osm.lat no accede a AC3.
4. Identidad canónica: `osm_id`. El `osm_username` se actualiza en cada login.
5. Sin cuenta OSM no es posible ser `admin` ni `editor`.
6. Cualquier usuario OSM puede completar OAuth; si no tiene rol (`role` NULL) o está inactivo, ve pantalla “sin acceso” y las APIs admin responden 403.
7. Bootstrap: usernames en `SEED_ADMIN_OSM_USERNAMES` (y/o ids en `SEED_ADMIN_OSM_IDS`) reciben `role=admin` en el primer OAuth que coincida. Match de username case-sensitive según `display_name` OSM en ese momento; después solo importa `osm_id`.

---

### HU-7.2 — Dashboard

**Como** editor o admin,  
**quiero** ver métricas de uso,  
**para** supervisar la instancia.

| Campo | Valor |
|-------|-------|
| Prioridad | Should |

**Criterios de aceptación:**

1. **Dashboard (editor y admin):** contadores — eventos activos, certificados emitidos, **`failed`**, consultas a permalinks (ampliable en F2/F3).
2. **Emisión fallida (Must F1, ficha del evento — no este dashboard):** listar certificados `failed` y `pending` con `issue_attempts > 0`. `retry-issue`. Ver [07 §3.1](./07-estados-y-ciclo-de-vida.md).
3. El **audit log** no vive aquí: [HU-7.5](#hu-75--audit-log-de-acciones-sensibles) (Must).

---

### HU-7.3 — Revocar certificado (y corrección de emitidos)

**Como** editor o admin,  
**quiero** revocar un certificado emitido por error y, si hace falta, emitir uno corregido,  
**para** que el permalink inválido deje de acreditarse y el titular reciba uno nuevo correcto.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |
| Fase | 2 para badge y verificación JSON. La revocación del certificado ya está en el panel. |

**Criterios de aceptación:**

1. **Endpoint:** `POST /api/v1/admin/certificates/{id}/revoke` con motivo opcional (`revoke_reason`). Estado `revoked` + `revoked_at`.
2. Permalink `/c/` muestra revocación (sin descarga del PDF válido). API verify: `{ valid: false, reason: "revoked" }`.
3. Si hay badge de evento vinculado, pasa a `revoked` en cascada.
4. **Revocación directa de badge:** `POST /api/v1/admin/badges/{id}/revoke` (motivo opcional). Para `event_role`, preferir revocar el certificado (cascada). Para `osm_activity`, este endpoint es el camino normal.
5. **Corrección de datos (decisión cerrada):** no hay PATCH de certificado `issued` ni regeneración del PDF. Procedimiento = **revocar + alta nueva** (nuevo slug). El UNIQUE `(participant_id, role_code, activity_key)` es **parcial:** solo entre filas con `status <> 'revoked'` (incluye `failed`), para permitir la nueva emisión tras revocar.
6. **Mientras `pending` o `failed`:** se pueden corregir metadatos o volver a dar de alta. También se puede revocar el certificado desde `pending`, `issued` o `failed`. Desde `failed`, el camino de render sigue siendo `retry-issue` (tras arreglar plantilla o fondo) o un alta nueva. La cascada al badge y `POST …/badges/{id}/revoke` siguen en la fase 2.
7. RBAC: editor y admin (matriz).
8. Escribe `audit_log` `certificate_revoke` / `badge_revoke` ([03 §5.2](./03-modelo-de-datos.md)).

---

### HU-7.4 — Gestión de usuarios del panel

**Como** admin,  
**quiero** listar quienes ya hicieron OAuth OSM y asignar o quitar roles (`admin`, `editor`),  
**para** controlar quién edita la instancia sin crear cuentas con contraseña.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Solo el rol `admin` accede a la gestión de usuarios.
2. Listado de `admin_users`: `osm_id`, `osm_username`, `role`, `is_active`, `last_login_at`.
3. Asignar/cambiar rol a `admin` o `editor`, o quitar rol (`NULL`).
4. Activar/desactivar usuario (`is_active`); desactivado ⇒ 403 en APIs admin aunque tenga rol.
5. No se crean usuarios “a mano” con password; el alta en BD ocurre al primer OAuth exitoso.
6. Un admin no puede desactivarse ni quitarse el rol a sí mismo si es el último `admin` activo (evitar lockout).
7. PATCH de `role` o `is_active` escribe `audit_log` (`user_role_change` / `user_activation_change`). El bootstrap del primer OAuth (seed ENV) **no** genera fila.

---

### HU-7.5 — Audit log de acciones sensibles

**Como** admin,  
**quiero** un registro persistente de quién cambió roles, importó lotes o (en F2) revocó y suprimió,  
**para** gobernar la instancia —sobre todo AC3— aunque el dashboard de métricas (HU-7.2) sea Should.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |
| Fase | 1 |

**Criterios de aceptación:**

1. Cada acción del catálogo cerrado ([03 §5.2](./03-modelo-de-datos.md#52-audit_log)) escribe **una** fila en `audit_log` en la **misma transacción** que el efecto. Fallo al auditar → **500** y rollback: el cambio no se aplica.
2. **Solo rol `admin`:** `GET /api/v1/admin/audit-log` paginado (quién, cuándo, `action`, entidad, `metadata`; filtros `action`, `from`, `to`). Editor → **403**. Sin CSV público ni API anónima.
3. Pantalla `/admin/audit` **F1** (tabla simple). F2 añade filas de revocar / erase / legal; F3, jobs e import awardees.
4. `metadata` **sin** nombre, correo ni documento completos, sin contraseñas y sin CSV crudo. `participant_update` guarda qué campos cambiaron; el correo, si se anota, va como `a**@dominio` y el documento como `***1234`. La supresión enmascara la metadata de auditoría de esa persona y de sus certificados. IP = la del **admin** (panel, tras `TRUST_PROXY`), no del titular; no aplica `LOG_REDACT_IP` de permalinks.
5. **Sin purga automática** en v1.0 (a diferencia de `permalink_access_log`, 90 días). Conservación = backups de BD.
6. Jobs F3 pueden escribir con `admin_user_id` NULL y `metadata.source=job`.

---

## Épica 8 — Personalización por instancia

### HU-8.1 — Branding por instancia

**Como** responsable de instancia,  
**quiero** configurar logo, colores y textos,  
**para** diferenciar osm.lat de AC3.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Configuración por variables de entorno o archivo por despliegue.
2. Sin valores de marca hardcodeados en el código (`SITE_NAME`, logo, colores, `SITE_FOOTER_TEXT`).
3. Crédito de **software** separado del branding de instancia (`SOFTWARE_*`): footer / búsqueda / pie de permalinks y página `/about` según [05 §10](./05-personalizacion-multi-instancia.md#10-atribución-del-software-multi-instancia).
4. El crédito enlaza al **repositorio** GitHub, no a la URL de otra instancia.
5. PDF e Issuer/Assertion Open Badges **no** incluyen atribución de software.
6. Colores `SITE_*` usados como texto o fondo de texto cumplen contraste WCAG AA (4,5:1) o el operador los corrige antes de prod (HU-1.6).

---

### HU-8.2 — Datos institucionales AC3 (config de instancia)

**Como** responsable AC3,  
**quiero** definir **una vez** razón social, NIT, representante legal, ciudad de expedición, disclaimer de participación y **N firmantes** (nombre, cargo, imagen) en la config de la instancia,  
**para** que todas las plantillas reutilicen los mismos valores al renderizar capas `legal.*`.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |
| Instancia | AC3 |

**Criterios de aceptación:**

1. Pantalla **admin** de instancia persiste **`instance_legal`** (razón social, NIT, representante, **ciudad de expedición**, **disclaimer**) y **`instance_legal_signers`** (hasta 8 slots estables: nombre, cargo, imagen → `stored_files`). Sin depender de paths en archivo de propiedades para el día a día. **`last_folio` no es editable** (lo incrementa el sistema al `issued`; [08 §2.4](./08-datos-legales-ac3-plantilla.md)). Borrar un slot **no** renumera los demás ([08 §2.5](./08-datos-legales-ac3-plantilla.md)). La fecha de expedición **no** se edita aquí: es `issued_at` ([08 §2.6](./08-datos-legales-ac3-plantilla.md)). El disclaimer tiene default de seed y máx. 500 caracteres ([08 §2.7](./08-datos-legales-ac3-plantilla.md)).
2. Valores también legibles al arranque desde ENV (`LEGAL_*`) como bootstrap opcional si la fila está vacía.
3. **Posición** en el PDF no se configura aquí; es en el editor visual (HU-3.1).
4. osm.lat: pantalla/`instance_legal` ausentes; capas `legal.*` no disponibles.
5. Página `/c/` de un certificado **`issued`** usa `legal_snapshot` (ambos modos); no lee `instance_legal` vigente. Issuer Open Badges lee `instance_legal` vigente (nuevas emisiones).
6. PATCH escribe `audit_log` `instance_legal_patch`.

Ver [08-datos-legales-ac3-plantilla.md](./08-datos-legales-ac3-plantilla.md) y [03 §7.2](./03-modelo-de-datos.md).

---

### HU-8.3 — Aviso de privacidad

**Como** titular o verificador,  
**quiero** leer en este sitio quién trata mis datos y cómo ejercer derechos,  
**para** no depender solo del formulario de registro del evento.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |
| Instancia | Ambas (AC3: Ley 1581; osm.lat: el mismo patrón, texto del operador) |

**Criterios de aceptación:**

1. Página pública **`/privacy`** con el aviso de la instancia (markdown/HTML **por despliegue**, no redactado en el código). Enlace en footer, búsqueda y pie de `/c/` (y `/b/` en F2).
2. El aviso indica al menos: responsable (nombre de la instancia), datos que se tratan, finalidad (emitir y verificar credenciales), que el permalink es público si se conoce el slug, canal ARCO (`PRIVACY_CONTACT_EMAIL`), y enlace a esta página.
3. El repositorio trae un **placeholder**; producción debe sustituirlo. Checklist de deploy AC3: texto real antes de datos de titulares.
4. No se afirma que “este sistema no trata datos” ni que el consentimiento “no aplica”.

---

### HU-8.4 — Supresión y rectificación ARCO (ops)

**Como** admin de la instancia,  
**quiero** un procedimiento y una acción de panel para rectificar o suprimir datos de un participante,  
**para** atender habeas data sin portal público de auto-baja (abusable).

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. **Rectificación** de un certificado `issued`: sigue siendo **revocar + alta nueva** (HU-7.3). En `pending`/`failed`: el editor corrige metadatos.
2. **Supresión:** `POST /api/v1/admin/participants/{id}/erase` — solo rol **`admin`**. No hay formulario público. Canal de solicitud: correo `PRIVACY_CONTACT_EMAIL` (runbook: verificar identidad).
3. Efectos de `erase` (atómico a nivel de ese participante):
   - `erased_at` / `erased_by` en `participants`; `full_name` → `Titular suprimido`; `email` → `erased-{id}@erased.invalid` (libera el correo original para un alta futura); documento NULL.
   - Todos sus certificados: `revoked` si no lo estaban; `revoke_reason` = `data_erasure`; **borrar** el objeto MinIO y dejar `/file` sin binario; `/c/` muestra revocado **sin** nombre ni documento.
   - Badges `event_role` vinculados: `revoked`, y `recipient_name` vacío.
   - Fuera de búsqueda pública por el email/documento anteriores.
   - La metadata de auditoría de esa persona y de sus certificados queda enmascarada.
   - Se borra el consentimiento de contacto de ese correo, si existía.
   - Borrar filas de `permalink_access_log` de esos certificados.
   - `audit_log`: acción `participant_erase` ([HU-7.5](#hu-75--audit-log-de-acciones-sensibles)).
4. El slug **no** se recicla.
5. Runbook: pasos de identidad, plazos de respuesta del operador, y que osm.lat usa el mismo endpoint.

Portal de auto-baja del titular = [evolución futura](./01-vision-y-alcance.md#11-evolución-futura-post-v10). **Fase 2** (el endpoint usa revocación). `/privacy` es **Fase 1**.

---

## Épica 9 — Open Badges de evento

### HU-9.1 — Badge automático al emitir certificado

**Como** participante de un evento,  
**quiero** que al obtener mi certificado también exista un Open Badge equivalente,  
**para** añadirlo a mi mochila digital además del PDF.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Al pasar un `certificate` a `issued`, se crea `badge_assertion` tipo `event_role`.
2. Permalink del badge: `/b/{slug}` distinto del certificado `/c/{slug}`.
3. La assertion incluye evidence con URL del certificado.
4. Revocar certificado revoca el badge vinculado.

---

### HU-9.2 — Página pública del badge

**Como** participante o verificador,  
**quiero** abrir `/b/{slug}` y ver el logro + JSON-LD + opción de exportar,  
**para** verificar o importar el badge.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. Muestra nombre del logro, emisor, fecha, estado (válido/revocado).
2. Enlace a endpoints OB estándar (`assertions/{uuid}.json`).
3. Botón "Copiar enlace de la insignia", con una instrucción para pegarlo en cualquier mochila. No depende de la dirección de un servicio concreto.

---

### HU-9.3 — Issuer y BadgeClass por instancia

**Como** admin,  
**quiero** que la instancia exponga un Issuer OB y clases de badge por evento/rol,  
**para** cumplir el estándar Open Badges.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |

**Criterios de aceptación:**

1. `GET /badges/issuer.json` por instancia.
2. BadgeClass `event_role` se **crea/actualiza al guardar** `allowed_roles` del evento (también en `draft`), **una por cada rol** (`UNIQUE (event_id, role_code)`). Upsert idempotente.
3. **`code`:** se asigna al crear (p. ej. `{event_slug}-{role_code}` o derivado estable del `event_id` + rol). **Inmutable** si se renombra el evento; solo se actualiza `name` / descripción visibles.
4. Endpoints OB de clase (`GET /badges/classes/{id}.json`) **responden si la clase existe**, aunque el evento esté `draft` (misma idea que permalinks: quien tiene la URL verifica). No hay catálogo público que enumere clases de eventos `draft`.
5. Imagen del badge configurable por BadgeClass (PNG/SVG **sin** baking).
6. `issuer.json` declara `revocationList` → `GET /badges/revocations.json`.
7. Assertion revocada: JSON **200** con `revoked: true`; se invalida `assertion_json`.

Ver [06-open-badges.md](./06-open-badges.md).

---

## Épica 10 — Badges de actividad OpenStreetMap

> Alcance **v1.0:** instancia **osm.lat**. Badges OSM en AC3: [evolución futura](./01-vision-y-alcance.md#11-evolución-futura-post-v10).

### HU-10.1 — Definir badge de actividad OSM

**Como** editor osm.lat,  
**quiero** crear un badge para un logro OSM (ej. 100 changesets),  
**para** reconocer actividad en la plataforma sin diploma PDF.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |
| Instancia | osm.lat |

**Criterios de aceptación:**

1. BadgeClass tipo `osm_activity` con nombre, descripción, imagen, criterios narrativos.
2. Opcional: regla estructurada (`metric`, `operator`, `value`) para automatización (catálogo en [06-open-badges.md](./06-open-badges.md)).
3. Sin certificado PDF asociado; sin datos personales (solo identidad OSM).
4. AC3 **no** ofrece esta familia (solo eventos propios). HOT / Tasking Manager = otra instancia futura.

---

### HU-10.2 — Importar awardees desde lista externa

**Como** editor osm.lat,  
**quiero** subir un CSV de usuarios OSM que ya cumplieron un criterio,  
**para** emitir badges masivamente.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |
| Instancia | osm.lat |

**Criterios de aceptación:**

1. CSV: **`osm_username` obligatorio**; `osm_id` opcional (+ opcional `earned_at`, `evidence_url`).
2. En el import: resolver `osm_username` → `osm_id` vía API OSM; persistir ambos en `osm_profiles`. Si la fila trae `osm_id` y el username no es el nombre actual ni un nombre anterior conocido de ese id, **rechazar la fila**: un `osm_id` mal escrito no entrega la insignia a otra persona. Username inexistente → error de fila.
3. Idempotente: no duplicar assertion para mismo **osm_id** + BadgeClass.
4. Informe de filas emitidas / ya existentes / error.
5. Botón **Descargar plantilla** (CSV de ejemplo) en la pantalla de import.

---

### HU-10.3 — Sincronizar badges vía reglas OSM (job)

**Como** editor osm.lat,  
**quiero** ejecutar (o programar) una evaluación de reglas contra datos OSM,  
**para** otorgar badges automáticamente a mappers elegibles.

| Campo | Valor |
|-------|-------|
| Prioridad | Should |
| Instancia | osm.lat |
| Fase | 3 |

**Criterios de aceptación:**

1. Job en Fase 3; catálogo inicial de métricas/umbrales y fuente por métrica en [06-open-badges.md](./06-open-badges.md) (antigüedad, changesets, trazas, días mapeando, diarios, amigos, notas).
2. Emite assertion solo si no existía para ese `osm_id` + BadgeClass.
3. Guarda evidence (enlace perfil OSM + timestamp de verificación).
4. **Candidatos del job (decisión cerrada):** solo `osm_profiles` con **email vinculado** (`email` NOT NULL y `linked_at` NOT NULL) y sin `osm_deleted_at` — mappers que se autenticaron / completaron HU-10.5. No descubre usuarios OSM desconocidos ni evalúa perfiles creados solo por import CSV sin vínculo. Sin perfiles vinculados, el job no emite nada (el import CSV HU-10.2 sigue siendo el camino masivo).
5. Si la API de OSM responde **410** para un candidato, se marca `osm_deleted_at` y no se vuelve a evaluar. Las insignias ya emitidas siguen verificándose. Un CSV de esa cuenta se rechaza con «La cuenta de OpenStreetMap está borrada».

---

### HU-10.4 — Consultar badges OSM por usuario (público)

**Como** mapper o visitante,  
**quiero** buscar badges de actividad OSM por **osm_id** o username,  
**para** ver logros públicos derivados de datos ya públicos en OSM.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |
| Instancia | osm.lat |

**Criterios de aceptación:**

1. Formulario público acepta **`osm_id`** (principal) u opcionalmente `osm_username` (resuelve a id vía API).
2. Lista badges `/b/{slug}` de actividad OSM de ese id (escaparte público).
3. **No** lista certificados ni badges de evento (privacidad distinta).
4. Mensaje genérico si no hay badges.

---

### HU-10.5 — Vincular usuario OSM con email de evento

**Como** participante/mapper,  
**quiero** asociar mi `osm_id` a mi email (código de un solo uso),  
**para** ver en un solo lugar certificados de eventos y badges OSM, y poder recibir badges automáticos del job (HU-10.3).

| Campo | Valor |
|-------|-------|
| Prioridad | **Must** |
| Instancia | osm.lat |
| Fase | 3 |

**Criterios de aceptación:**

1. **OAuth OSM público** (distinto del panel admin): mismo `OSM_OAUTH_CLIENT_ID`/`SECRET`, callback propio (`OSM_OAUTH_PUBLIC_REDIRECT_URI` → `/api/v1/public/auth/osm/callback`). Tras login se crea/actualiza `osm_profiles` y se abre sesión de mapper (cookie `cert_mapper_session` + tabla `mapper_sessions`). **No** otorga rol admin/editor.
2. El mapper indica un **email** (normalizado `trim`+`lower`) y recibe **código de un solo uso** por SMTP (TTL **20 min**, un solo uso). Al confirmarlo: `osm_profiles.email` + `linked_at`. Relación **1:1** (`email` UNIQUE cuando NOT NULL; un `osm_id` un email).
3. Códigos en tabla **`osm_email_link_codes`** (hash del código, no plaintext; `expires_at`; `consumed_at`). Rechazar si el email ya está vinculado a otro `osm_id`, o si el perfil ya tiene otro email vinculado (v1.0: sin “cambiar email”; soporte = ops/SQL).
4. **Vista unificada** (`/me`, autenticada): certificados `/c/` y badges de evento del **email vinculado** + badges `/b/` de actividad OSM del **`osm_id`**. Sin sesión mapper → login OAuth; sin vínculo → solo flujo de código (no listar por email tecleado).
5. Sin vínculo no se mezclan identidades (evita spoofing). La búsqueda pública por email/documento (**HU-1.2**) sigue existiendo aparte y **no** sustituye a `/me`.
6. Antes de pedir el código, `/me` muestra una casilla **sin marcar**. El texto usa el nombre de la comunidad de la instancia (`SITE_FOOTER_TEXT`, o `SITE_NAME` si el pie está vacío). Vincular el correo funciona igual si no se marca. El permiso se guarda **solo al confirmar el código**, en `contact_consents`, aparte del correo del certificado. Después se puede retirar o dar desde Mi cuenta. Cada cambio escribe `contact_consent_change` sin el correo completo. El envío de un boletín queda fuera de esta versión: aquí solo se guarda el permiso.
7. **SMTP obligatorio** en osm.lat F3 para este flujo (no solo “opcional para enlace de certificado”).

---

### HU-10.6 — Identidad OSM: osm_id + username

**Como** sistema,  
**quiero** almacenar **`osm_id` inmutable** y **`osm_username` actualizable**,  
**para** que renombrados no reasignen badges a otra persona.

| Campo | Valor |
|-------|-------|
| Prioridad | Must |
| Instancia | osm.lat |

**Criterios de aceptación:**

1. `osm_id` es clave de identidad; UNIQUE NOT NULL en `osm_profiles`.
2. `osm_username` no es UNIQUE; se actualiza al sincronizar con API OSM.
3. Import CSV: **`osm_username` obligatorio**; `osm_id` opcional. Resolver username → `osm_id` en el momento del import y persistir ambos.
4. Si el CSV trae `osm_id` y el username no es el actual ni uno guardado en `previous_usernames` (o el `osm_username` de admin de ese id) → error de fila. El `osm_id` no gana por sí solo.
5. Badges (`badge_assertions`) referencian **`osm_profile_id`**, nunca username suelto.
6. Tras renombrado OSM, el mismo `osm_id` conserva todos los badges; la UI muestra username actual.

---


## Matriz resumen

| ID | Historia | Prioridad |
|----|----------|-----------|
| HU-1.1 | Permalink | Must |
| HU-1.2 | Búsqueda por identidad | Must |
| HU-1.2b | Prohibir listado por evento | Must |
| HU-1.3 | Verificación | Must |
| HU-1.4 | Datos correctos | Must |
| HU-1.5 | Legal AC3 | Must |
| HU-1.6 | Accesibilidad WCAG 2.2 AA | Must |
| HU-2.1 | Múltiples roles | Must |
| HU-2.2 | Plantilla por rol | Should |
| HU-3.1 | Editor visual | Must |
| HU-3.2 | Preview plantilla | Should |
| HU-4.1 | Certificado pregenerado | Must |
| HU-4.2 | Evento pregenerated_only | Should |
| HU-5.1 | Crear evento | Must |
| HU-5.2 | Sede única (admin/CSV) | Must |
| HU-5.3 | Doc por país | Must |
| HU-5.4 | Sedes | Must |
| HU-6.1 | Alta individual | Must |
| HU-6.2 | CSV | Must |
| HU-7.1 | Login OAuth OSM | Must |
| HU-7.2 | Dashboard (métricas) | Should |
| HU-7.3 | Revocación | Must |
| HU-7.4 | Gestión usuarios panel | Must |
| HU-7.5 | Audit log acciones sensibles | Must |
| HU-8.1 | Branding | Must |
| HU-8.2 | Legal AC3 | Must |
| HU-8.3 | Aviso de privacidad | Must |
| HU-8.4 | Supresión ARCO (admin) | Must |
| HU-9.1 | Badge auto por certificado | Must |
| HU-9.2 | Página `/b/{slug}` | Must |
| HU-9.3 | Issuer + BadgeClass | Must |
| HU-10.1 | Badge actividad OSM | Must |
| HU-10.2 | Import awardees CSV | Must |
| HU-10.3 | Job reglas OSM | Should |
| HU-10.4 | Buscar badges por osm_id | Must |
| HU-10.5 | Vincular OSM + evento | Must |
| HU-10.6 | osm_id + username | Must |
