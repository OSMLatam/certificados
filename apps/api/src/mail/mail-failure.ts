export const MAIL_REJECTED_MESSAGE =
  "El servidor de correo rechazó el envío: revisa que el remitente esté autorizado en el proveedor";

/** The panel sees a fixed sentence. The log and the audit keep a short reason without hosts or addresses. */
export function describeMailFailure(error: unknown, secrets: string[]): { detail: string; publicMessage: string } {
  const raw = error instanceof Error && error.message.trim() ? error.message : "el servidor de correo rechazó el envío";
  let detail = raw.replace(/\s+/g, " ").trim();
  for (const secret of secrets) {
    if (secret) {
      detail = detail.split(secret).join("***");
    }
  }
  detail = detail.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "***");
  detail = detail.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "***");
  detail = detail.replace(/\b[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,}\b/gi, "***");
  detail = detail.replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi, "***");
  if (detail.length > 180) {
    detail = `${detail.slice(0, 177)}…`;
  }
  return { detail, publicMessage: MAIL_REJECTED_MESSAGE };
}
