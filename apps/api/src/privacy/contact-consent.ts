import type { AppEnv } from "../config/env";

export const CONTACT_CONSENT_VERSION = "2026-11-30";

export type ContactSource = "me" | "csv";

export function communityName(env: Pick<AppEnv, "SITE_FOOTER_TEXT" | "SITE_NAME">): string {
  const footer = env.SITE_FOOTER_TEXT.trim();
  return footer || env.SITE_NAME;
}

export function contactConsentSentence(community: string): string {
  return `Acepto que ${community} me escriba a este correo sobre temas relacionados con OpenStreetMap (eventos, mapatones, convocatorias). Puedo retirar este permiso cuando quiera desde Mi cuenta.`;
}

export function contactDecisionLabel(when: Date): string {
  return new Intl.DateTimeFormat("es-CO", { dateStyle: "long", timeZone: "America/Bogota" }).format(when);
}

/** Excel treats a leading = + - or @ as a formula. A leading apostrophe keeps the cell as text. */
export function csvCell(value: string): string {
  let text = value.replace(/[\r\n]+/g, " ");
  if (/^[=+\-@\t]/.test(text)) {
    text = `'${text}`;
  }
  if (/[;"']/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function contactSourceLabel(source: string): string {
  if (source === "me") {
    return "Mi cuenta";
  }
  if (source === "csv") {
    return "Importación";
  }
  return source;
}
