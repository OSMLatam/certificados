# Documentación — Certificados y Open Badges

Especificación de producto **v1.0** del sistema de **certificados de evento** y **Open Badges** (evento + actividad OSM), con dos instancias independientes del mismo código.

**Estado (noviembre 2026):** en [certificados.osm.lat](https://certificados.osm.lat/) están **implementadas las fases 1, 2 y 3** (certificados, badges de evento, badges OSM, `/me`, Turnstile, SMTP). El perfil AC3 (`INSTANCE=ac3`, pie legal, folio) está en el código; su despliegue en `certificados.ac3.org.co` depende del servidor/DNS institucional.

**Origen del proyecto:** ver [Historia](../README.md#historia) en el README del repositorio.  
**Para editores:** [Manual del editor](./manual-editor.md).

---

## Despliegues

| Instancia | URL | Rol |
|-----------|-----|-----|
| osm.lat | [certificados.osm.lat](https://certificados.osm.lat/) | Comunitario LATAM + badges OSM (producción F1–F3) |
| AC3 | `certificados.ac3.org.co` | Institucional; legal en todos los eventos de la instancia (despliegue pendiente) |

**Repositorio de código:** GitHub. **Producción osm.lat:** Docker Compose en el servidor comunitario.

---

## Índice

| Documento | Contenido |
|-----------|-----------|
| [01 — Visión y alcance](./01-vision-y-alcance.md) | Objetivos, **alcance v1.0** (§10) vs **evolución futura** (§11), instancias |
| [02 — Historias de usuario](./02-historias-de-usuario.md) | Historias con criterios de aceptación |
| [03 — Modelo de datos](./03-modelo-de-datos.md) | Esquema BD, CSV, identidad OSM |
| [04 — Flujos funcionales](./04-flujos-funcionales.md) | Permalinks, búsqueda, emisión |
| [05 — Multi-instancia](./05-personalizacion-multi-instancia.md) | Config osm.lat / AC3, despliegue, **atribución del software (§10)** |
| [06 — Open Badges](./06-open-badges.md) | Issuer, event_role, osm_activity |
| [07 — Estados y ciclo de vida](./07-estados-y-ciclo-de-vida.md) | pending / issued / failed / revoked |
| [08 — Datos legales AC3](./08-datos-legales-ac3-plantilla.md) | Config instancia + capas `legal.*` |
| [09 — Plan de implementación](./09-plan-de-implementacion.md) | Stack, 3 fases (cerradas en osm.lat), pruebas (§11) |
| [10 — Diseño de código](./10-diseno-codigo-y-anexos.md) | Monorepo, módulos Nest, ENV, health, **seguridad/abuso/carga (§10)**, CSV/seeds |
| [11 — Manuales (outline)](./11-manuales-ops-y-usuario.md) | Runbook ops (outline F3) + enlaces a manual editor y `/help` |
| [Manual del editor](./manual-editor.md) | Cómo crear un evento, la plantilla y los participantes |

---

## Decisiones clave

| Tema | Decisión |
|------|----------|
| Certificado evento | `/c/{slug}` PDF + badge `/b/{slug}` automático |
| Badge actividad OSM | Solo `/b/{slug}`; criterios CSV o jobs OSM (fuente por métrica) |
| Búsqueda pública | Solo correo, documento u `osm_id` del titular |
| Multi-rol | Varios certificados por persona y evento |
| Plantillas | Default `role_code` NULL + `default_template_id`; tokens canónicos ([04](./04-flujos-funcionales.md)) |
| Pregenerados | Upload de PDF/imagen + permalink |
| Identidad OSM | `osm_id` inmutable + username actualizable; vínculo email vía `/me` (F3) |
| Documento | `country_identity_config.normalize`: `digits` \| `alnum` \| `raw` (por tipo, no por `if` de país) |
| Datos legales AC3 | Config instancia + capas en plantilla |
| Anti-abuso / carga | Rate limit + `TRUST_PROXY`, PDF sin regenerar, `robots.txt`, Puppeteer no-root, zip-slip/bomb, Turnstile F3 ([10 §10](./10-diseno-codigo-y-anexos.md#10-seguridad-abuso-y-protección-de-carga)) |
| Atribución software | Footer/`/about`/health; no en PDF ni JSON-LD OB ([05 §10](./05-personalizacion-multi-instancia.md#10-atribución-del-software-multi-instancia)) |
| Verify JSON | `GET /api/v1/verify/c|b/{slug}` (F2); `/c/` + metadata con `checksum_sha256` |
| Autenticidad | Permalink oficial + SHA-256 público; OB 2.0 hosted = deuda; destino badges = OB 3.0; sin PAdES en v1.0 ([10 §10.2](./10-diseno-codigo-y-anexos.md#102-modelo-de-autenticidad-decisión-cerrada)) |
| Habeas data | Aviso `/privacy` + ARCO ops/admin (`erase`); sin auto-baja; log `/c/` 90 días; `issued` se conserva hasta ARCO |
| Audit log | Acciones sensibles Must (HU-7.5); dashboard de métricas Should (HU-7.2). Catálogo [03 §5.2](./03-modelo-de-datos.md#52-audit_log) |
| Corrección emitido | Revocar + alta nueva (sin editar PDF issued) |
| Soft-delete / draft | Oculta búsqueda; permalinks y clases OB por URL siguen vivos |
| Email participante | Obligatorio u opcional según instancia; **único por evento** si hay correo. SMTP de enlace = F3 (`send-link` + códigos `/me`) |
| i18n | Español v1; cadenas externalizadas |
| CSV | Delimitador fijo `;` |
| PDF | A4 landscape @ 150 DPI; tipografías abiertas embebidas |
| CSV import | Atómico (solo CSV); error → 0 escrituras |
| Sesión admin | Cookie + tabla `admin_sessions` (Postgres). Redis solo para BullMQ en F3 (osm.lat) |
| Legal AC3 | Tabla `instance_legal` + firmantes (slots 1..8) + ciudad de expedición + disclaimer; folio global; `issued_at` ≠ fecha evento; `legal_snapshot` al `issued` |
| Contrato `/c/` | SPA + metadata (único lazy issue) + `/file` (**409** si pending o failed); crawlers no emiten; `failed` no relanza Chromium |
| Emisión masiva | **No** en v1.0 (decisión cerrada). Sin ZIP de PDFs ni botón “emitir pendientes”. Papel el mismo día = pregenerados ([07 §3.2](./07-estados-y-ciclo-de-vida.md#32-emisión-masiva-e-impresión--decisión-cerrada)) |
| Ops | Backup → migrate → `/ready`; rollback = restore. Alertas por correo (`OPS_ALERT_EMAIL`); **sin** Prometheus ([10 §8.1](./10-diseno-codigo-y-anexos.md#81-migraciones-rollback-y-alertas-ops--decisión-cerrada)) |
| Volumen | 50–200 certs/evento, pocos eventos/año; `PDF_CONCURRENCY=1`; backups diarios ([01 §5.1](./01-vision-y-alcance.md#51-volumen-y-desempeño--decisión-cerrada)) |
| Accesibilidad | WCAG 2.2 AA en HTML público y formularios admin (HU-1.6). Lienzo Konva y PDF/UA = excepción / post-v1.0 |
| Verify en lote | **No** en v1.0. Un slug por request; 60/min + `Retry-After` |
| Emisión storage | Put MinIO → luego UPDATE `issued`; CSV↔ZIP biyectivo; slug retry 5× |
| Vínculo cert↔badge | FK solo en `badge_assertions.certificate_id` |
| Formato Open Badges | **2.0 hosted**; `revocationList`; sin baking PNG; `assertion_json` se invalida al revocar ([06](./06-open-badges.md)) |
| SMTP enlace | F3 `send-link` (reenviar = mismo); **sin** parser de rebotes |

---

## Próximos pasos

1. Desplegar la instancia **AC3** cuando existan servidor, DNS y aviso `/privacy` real.
2. Validar con eventos reales (piloto osm.lat / SotM Colombia) y reputación SMTP (SPF/DKIM).
3. Evolución post-v1.0 según [01 §11](./01-vision-y-alcance.md#11-evolución-futura-post-v10) (OB 3.0, etc.), sin reabrir el plan F1–F3.

---

## Licencia

Esta documentación (`docs/`) está bajo [CC BY 4.0](../LICENSE-DOCS). El código del repositorio está bajo [MIT](../LICENSE).
