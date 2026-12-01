import { publicDocument, type PublicChrome } from "../certificates/public-chrome";
import type { CheckState, ReadyChecks } from "./ready-report";

// Redis is not listed. A job that was never configured is omitted instead of shown as "No configurado".
const LABELS: { key: keyof ReadyChecks | "web"; label: string }[] = [
  { key: "database", label: "Base de datos" },
  { key: "storage", label: "Almacenamiento" },
  { key: "web", label: "Página web" },
  { key: "osm_api", label: "Conexión con OpenStreetMap" },
  { key: "smtp", label: "Correo de salida" },
  { key: "osm_job", label: "Trabajos programados" },
];

export function statusPage(chrome: PublicChrome, checks: ReadyChecks, checkedAt: Date): string {
  const when = new Intl.DateTimeFormat("es-CO", { dateStyle: "long", timeStyle: "short", timeZone: "America/Bogota" }).format(checkedAt);
  const rows = LABELS.filter((item) => item.key !== "osm_job" || checks.osm_job !== "not_configured")
    .map((item) => {
      const state: CheckState = item.key === "web" ? "up" : checks[item.key];
      return `<li><span class="luz ${state}">${word(state)}</span> ${escape(item.label)}</li>`;
    })
    .join("\n");
  const main = `<h1>Estado del servicio</h1>
<p>Última revisión: <time datetime="${checkedAt.toISOString()}">${escape(when)}</time> (hora de Bogotá).</p>
<ul class="estado">
${rows}
</ul>`;
  return publicDocument({ title: `${chrome.siteName}: estado`, chrome, main, head: statusStyle() });
}

function word(state: CheckState): string {
  if (state === "up") {
    return "En servicio";
  }
  if (state === "down") {
    return "No disponible";
  }
  return "No configurado";
}

function statusStyle(): string {
  return `<style>
    .estado { list-style: none; padding: 0; }
    .luz { display: inline-block; min-width: 9rem; margin-right: 0.6rem; font-weight: 700; }
    .luz.up { color: #0b3d0b; }
    .luz.down { color: #8a1f1f; }
    .luz.not_configured { color: #5c5346; }
  </style>`;
}

function escape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
