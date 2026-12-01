# Manuales — operación, editor y ayuda

**Versión:** 1.0  
**Fecha:** 2026-11-30  
**Estado:** Manual del editor, ayuda `/help` y [manual de operación](./ops.md) **entregados** (30 de noviembre de 2026).

Los emails y datos de participantes suelen llegar desde **otra plataforma de registro**. Eso **no** exime a la instancia de tratar los datos que almacena y publica. v1.0: aviso `/privacy` + ARCO por ops/admin (HU-8.3, HU-8.4). Estos manuales no sustituyen el texto legal que debe redactar el operador (sobre todo AC3 / Ley 1581).

---

## 1. Documentos

| Documento | Audiencia | Dónde | Estado |
|-----------|-----------|--------------------|--------|
| **Manual de operación (runbook)** | Quien despliega/mantiene el servidor | [ops.md](./ops.md) | **Entregado (versión 1)**, 30 de noviembre de 2026 (F3.12) |
| **Manual del editor / admin** | Quien crea eventos y carga gente | [manual-editor.md](./manual-editor.md) | **Entregado (versión 1)**, 25 de noviembre de 2026 |
| **Ayuda pública (corta)** | Titular del certificado | Página `/help` + enlace bajo la búsqueda | Entregada en `/help` |

---

## 2. Manual de operación (runbook)

**Entregado (versión 1):** [ops.md](./ops.md), 30 de noviembre de 2026.

Ahí está el servidor de certificados.osm.lat: túnel y Compose, secretos, OAuth, publicación, migraciones, respaldos pareados de Postgres y MinIO, restore, avisos, SMTP, Redis, ARCO, identidades repetidas y el vaciado de datos de eventos.

Fuera de ese manual: el diseño de plantillas y la carga CSV (manual del editor), y la redacción jurídica del aviso. El repo solo exige que `/privacy` exista y no mienta sobre el tratamiento.

---

## 3. Manual del editor / admin

**Entregado (versión 1):** [manual del editor](./manual-editor.md), con las capturas en `docs/manual-editor/img/`.

Objetivo: organizar un evento piloto sin leer toda la especificación.

### 3.1. Contenidos mínimos

1. **Roles** — qué puede editor vs admin (RBAC).
2. **Login** — “Iniciar sesión con OSM”; pantalla sin acceso.
3. **Crear evento** — `draft` / `active`; evento `generated` se crea en `draft` y **no** se activa sin plantilla default; qué pasa al desactivar (`active`→`draft`: sale de búsqueda, permalinks vivos).
4. **Sedes** — 0 / 1 / N; inferencia; sede = texto en certificado, no identidad.
5. **Plantilla visual** — fondo, capas; A4 @ 150 DPI; fuentes abiertas. **Vista previa** pide el PDF real con datos de ejemplo (el folio y la fecha de expedición salen como —). El lienzo **no** es totalmente accesible con teclado (HU-1.6); la paleta sí.
6. **Participantes** — alta individual; CSV atómico (todo o nada) + incremental; plantilla descargable. El correo puede ir vacío si la fila trae país, tipo y número. Sin correo ni documento, el lote no se importa. Un mismo correo con cédulas distintas tampoco. La columna `acepta_contacto` es opcional (`si` o `no`). Si no viene, no hay permiso para escribirles. El correo del certificado se usa para buscarlo y enviarle el enlace; no autoriza otros mensajes.
7. **Pregenerados** — 1:1 y sheet+ZIP; CSV↔ZIP 1:1 (falta/sobrante tumba el lote); rol ∈ `allowed_roles`; mismas reglas atómicas. Si al editar o reemitir queda sin archivo, la ficha dice «Falta subir el archivo».
8. **Multi-rol** — una fila/certificado por rol.
9. **Permalinks** — cómo compartir `/c/{slug}`; emisión lazy; **no** hay ZIP de PDFs ni “emitir todos”; si hace falta papel el día del evento, imprimir **pregenerados** fuera y luego subirlos. Verificación = sitio oficial + SHA-256 del archivo (no “firma digital” de la rúbrica); `/file` pending/failed → 409. **F3:** botón enviar/reenviar enlace (tope 15 min). Si no llega el correo: no hay magia de rebotes; copiar el permalink o corregir el email.
10. **Búsqueda pública** — qué ve el titular (sin listar por evento).
11. **Revocación y reemisión** — **Revocar** en la ficha, con motivo opcional. El certificado deja de descargarse y su página dice que fue revocado. **Reemitir** revoca los emitidos de esa persona, crea reemplazos `pending` y guarda `replaced_by_certificate_id`. El badge del reemplazo sigue `pending` hasta que el certificado nuevo pase a `issued`. En `pending`/`failed` se puede corregir con **Editar persona** o usar `retry-issue`. Revocar solo la insignia es `POST …/badges/{id}/revoke`.
12. **Emisión fallida (F1)** — listado en ficha del evento; umbral `PDF_MAX_ISSUE_ATTEMPTS`; no relanzar Chromium en `failed`.
13. **Legal AC3 (F2)** — pantalla admin; capas `legal.*` y `legal.signer.{n}.*` (hasta 8 slots); folio global; pie legal = ciudad + `issued_at` (≠ fecha del evento) + disclaimer de participación (editable; snapshot).
14. **Badges OSM (F3, osm.lat)** — BadgeClass, import awardees, job (visión de editor).
15. **Soft-delete** — ocultar evento vs revocar credencial. **Restore** (solo ops):

```sql
UPDATE events SET deleted_at = NULL, updated_at = now() WHERE id = '<event-uuid>';
```

Sin pantalla ni API de restore en v1.0.
16. **Datos del titular** — ARCO: el titular escribe a `PRIVACY_CONTACT_EMAIL`. **Editar persona** corrige nombre, correo y documento de un `pending` o `failed` y, si cambia el nombre, el de las insignias aún no emitidas. **Suprimir datos** (solo admin) deja el nombre «Titular suprimido», el correo `erased-{id}@erased.invalid`, el motivo `data_erasure`, vacía `recipient_name` y borra el consentimiento de contacto de ese correo. No hay auto-baja. Un emitido se rectifica con **Reemitir**, no editando el PDF. El permiso opcional de contacto se da en `/me` o con `acepta_contacto` en el CSV, se retira en Mi cuenta y un admin lo descarga en Usuarios. El correo de un certificado sin ese permiso no sale en esa lista.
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
7. (osm.lat) El correo vinculado en `/me` sirve para ver los certificados. La casilla de contacto es aparte y se puede retirar en la misma página.

---

## 5. Relación con la especificación

| Tema | Spec canónica | Manual |
|------|---------------|--------|
| Reglas de negocio | 01–08 | Resume / “cómo hacerlo en la UI” |
| Fases y tests | 09 | No duplicar |
| ENV, módulos, seguridad | 10 | Ops cita 10 + `.env.example` |
| Consentimiento registro del evento | Otra plataforma | El aviso `/privacy` de **esta** instancia sí aplica |

---

## 6. Variables de cada instancia

El detalle operativo está en [ops.md](./ops.md) §16. Lo que el código sí lee:

| Variable | osm.lat | AC3 |
|----------|---------|-----|
| `BADGES_ENABLED` | `true` | `false`. No crea insignias al emitir. `/b/` y `/badges/` responden 404. El panel no muestra Insignias |
| `SITE_PRIMARY_COLOR` | `#0b3d0b` | `#001487` |
| `SITE_ACCENT_COLOR` | `#7ebc6f` | `#FF6B5D`. Solo se pinta si contrasta con el principal |
| `SITE_LOGO_URL` / `SITE_FAVICON_URL` | `/assets/logo.svg` y `/assets/favicon-32.png` | Igual. El contenedor web copia `docker/instances/<INSTANCE>/` |
| `SITE_FOOTER_TEXT` / `SITE_ORG_URL` | Texto de la comunidad, sin enlace obligatorio | Asociación de Cartografía Colaborativa de Colombia - AC3 → https://www.ac3.org.co |
| `SITE_ABOUT_TEXT` | Vacío | El párrafo de AC3 en `/about` |
| `PRIVACY_NOTICE_FILE` | El aviso de la comunidad | `docs/anexos/privacy-notice.ac3.md` |
| `PRIVACY_CONTACT_EMAIL` | El de la comunidad | `contacto@ac3.org.co` |

`/osm` y `/me` solo existen con `INSTANCE=osm_lat`. Razón social, NIT, folio y firmantes se editan en Datos legales. El entorno no los siembra.

## 7. Referencias

- [Plan de implementación — F3.12](./09-plan-de-implementacion.md)
- [Multi-instancia — backups](./05-personalizacion-multi-instancia.md)
- [Diseño de código — ENV](./10-diseno-codigo-y-anexos.md)
- [Estados — draft/active](./07-estados-y-ciclo-de-vida.md)
