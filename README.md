# Certificados y Open Badges

Sistema de **certificados de evento** (`/c/{slug}`) y **Open Badges** (`/b/{slug}`), con logros de actividad en OpenStreetMap. Especificación de producto **v1.0**; en [certificados.osm.lat](https://certificados.osm.lat) están **implementadas las fases 1, 2 y 3**.

## Características

- **Certificados de evento** con permalink estable `/c/{slug}`, PDF bajo demanda y verificación pública (nombre, rol, fecha, checksum SHA-256).
- **Búsqueda pública** por correo **o** por documento (país → tipo → número), con Turnstile y límites anti-abuso.
- **Open Badges 2.0 hosted** por rol de evento (`/b/{slug}`) y **insignias de actividad OSM** (antigüedad, changesets, trazas, etc.).
- **Editor visual de plantillas** (capas, fondo, QR, tokens) e import/export ZIP; plantilla por rol o general.
- **Alta e import CSV** de participantes (y pregenerados); varios roles por persona en el mismo evento.
- **Panel admin** con OAuth OpenStreetMap, roles admin/editor, auditoría y revocación (certificado ↔ badge).
- **Cuenta del mapper** (`/me`): OAuth público, vínculo email con código SMTP y vista unificada de certificados e insignias.
- **Envío de enlace** del certificado por correo (`send-link`) y códigos de vinculación; un SMTP por instancia.
- **Multi-instancia** con el mismo código: comunitario ([osm.lat](https://certificados.osm.lat)) e institucional AC3 (pie legal, folio, firmantes).
- **Privacidad**: aviso `/privacy`, canal ARCO, supresión admin; sin listados públicos de asistentes.

## Historia

En la comunidad OSM Latam es habitual que los participantes pidan certificados por los roles que desempeñaron en un evento (asistente, organizador, ponente, etc.).

Para el **State of the Map Latam 2024** (Belém) y el **2025** (Medellín), Yasmila (@la_nenemini) elaboró los certificados a mano y los publicó en GitHub (repositorios de la organización [OSMLatam](https://github.com/OSMLatam)). El enfoque funciona, pero no escala: cada evento vuelve a depender de trabajo manual.

Más adelante apareció la herramienta de certificados FLISoL creada por **Camilo Losada**. Tras revisarla, el código resultó difícil de mantener y evolucionar, y el alcance no encajaba con lo que necesitaba la comunidad (multi-instancia, Open Badges, identidad OSM, etc.).

**David Ríos** empezó a probar ese software y, junto con **Andrés Gómez**, decidieron diseñar un sistema nuevo: el mismo producto para toda la comunidad OSM Latam, de modo que cualquier organizador pueda emitir certificados de sus eventos con facilidad.

En paralelo, **AC3** —capítulo local de la OpenStreetMap Foundation (OSMF) en Colombia, con personería jurídica— puede emitir certificados con mayor respaldo institucional en el país. Por eso el diseño contempla dos instancias con el mismo código: una comunitaria ([certificados.osm.lat](https://certificados.osm.lat)) y otra institucional (`certificados.ac3.org.co`).

## Instancias

| Instancia | URL | Notas |
|-----------|-----|--------|
| osm.lat | https://certificados.osm.lat | Producción; fases 1–3 |
| AC3 | https://certificados.ac3.org.co | Mismo código (`INSTANCE=ac3`); despliegue institucional pendiente de su servidor/DNS |

`MENU_SCRIPT_URL` es opcional. Si está vacía o no está definida, las páginas públicas y la CSP Report-Only quedan como hoy. Si tiene valor, cada página HTML pública carga ese script justo antes de `</body>` (`defer`) y la CSP añade el origen de la URL a `script-src` y `connect-src`. En AC3: `https://ac3colombia.github.io/menu/ac3-menu.js`. No se inyecta en PDF ni en JSON. Detalle en [`.env.example`](./.env.example).

## Manuales

- **[Manual del editor](./docs/manual-editor.md)** — crear eventos, plantillas y participantes (con capturas).
- [Ayuda pública](https://certificados.osm.lat/help) — para quien busca su certificado (`/help`).
- [Manual de operación](./docs/ops.md) — publicar, respaldar y restaurar el servidor.
- [Índice de manuales](./docs/11-manuales-ops-y-usuario.md) — runbook, editor y ayuda pública.

## Documentación

Índice completo: [`docs/README.md`](./docs/README.md)

- [Visión y alcance](./docs/01-vision-y-alcance.md)
- [Historias de usuario](./docs/02-historias-de-usuario.md)
- [Modelo de datos](./docs/03-modelo-de-datos.md)
- [Flujos funcionales](./docs/04-flujos-funcionales.md)
- [Multi-instancia](./docs/05-personalizacion-multi-instancia.md)
- [Open Badges](./docs/06-open-badges.md)
- [Estados y ciclo de vida](./docs/07-estados-y-ciclo-de-vida.md)
- [Datos legales AC3 y plantilla](./docs/08-datos-legales-ac3-plantilla.md)
- [Plan de implementación — 3 fases](./docs/09-plan-de-implementacion.md)
- [Diseño de código y anexos](./docs/10-diseno-codigo-y-anexos.md)
- [Manual de operación](./docs/ops.md)
- [Manuales](./docs/11-manuales-ops-y-usuario.md)

**Estado:** producto v1.0; **fases 1–3 implementadas** en osm.lat (noviembre 2026). La spec sigue siendo la referencia de comportamiento; el plan por fases documenta cómo se construyó.

Anexos: [`.env.example`](./.env.example), [CSV ejemplo](./docs/anexos/csv/), [seeds YAML](./docs/anexos/seed/).

---

## Implementación en 3 fases

Detalle: [`docs/09-plan-de-implementacion.md`](./docs/09-plan-de-implementacion.md).

| Fase | Alcance | Estado |
|------|---------|--------|
| **1** | Certificados core (osm.lat): admin, editor, PDF, `/c/`, búsqueda | **Hecha** |
| **2** | Open Badges de evento, revocación, `legal_snapshot` / perfil AC3 | **Hecha** (código listo; instancia AC3 pendiente de despliegue) |
| **3** | Badges OSM, `/me`, jobs, Turnstile, SMTP | **Hecha** (osm.lat) |

---

## Pruebas

Las pruebas corren con el runner de Node y con Vitest, contra PostgreSQL y MinIO reales en la integración.

| Paquete | Herramienta | Qué cubre |
|---------|-------------|-----------|
| `apps/api` | `node:test` (`node --import tsx --test`) | Servicios, reglas y pruebas de integración (Prisma, permalink, búsqueda, emisión, badges, correo) |
| `apps/web` | `node:test` | Páginas de admin, editor y auditoría |
| `packages/shared` | Vitest | Layout, tokens y validaciones compartidas |

En cada push y pull request, GitHub Actions levanta PostgreSQL 16 y MinIO, aplica las migraciones y el seed, crea el bucket, y ejecuta `pnpm lint` y `pnpm test`. El job instala Chrome y Poppler porque varias pruebas generan un PDF y leen su texto. No hay SMTP en esa corrida.

Detalle: [`docs/09-plan-de-implementacion.md` §11](./docs/09-plan-de-implementacion.md) y [`docs/04-flujos-funcionales.md` §10–11](./docs/04-flujos-funcionales.md).

---

## Licencia

| Contenido | Licencia |
|-----------|----------|
| Código fuente y archivos del proyecto (salvo `docs/`) | [MIT](./LICENSE) |
| Documentación en `docs/` | [CC BY 4.0](./LICENSE-DOCS) |

Las marcas y logos de OpenStreetMap, OSM Latam, osm.lat y AC3 **no** están cubiertos por estas licencias.
