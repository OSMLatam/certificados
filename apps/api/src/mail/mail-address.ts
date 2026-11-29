import type { AppEnv } from "../config/env";

const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

export type Mailbox = { name: string; address: string };

export function isEmailAddress(value: string): boolean {
  return EMAIL.test(value.trim());
}

export function allowedMailDomains(env: Pick<AppEnv, "MAIL_ALLOWED_DOMAINS">): string[] {
  return env.MAIL_ALLOWED_DOMAINS.split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0);
}

export function emailDomain(address: string): string {
  return address.trim().toLowerCase().split("@")[1] ?? "";
}

export function domainAllowed(env: Pick<AppEnv, "MAIL_ALLOWED_DOMAINS">, address: string): boolean {
  const domain = emailDomain(address);
  return domain.length > 0 && allowedMailDomains(env).includes(domain);
}

/** `Name <addr@host>` or a bare address. */
export function parseMailbox(value: string): Mailbox | null {
  const trimmed = value.trim();
  const wrapped = /^(.*)<([^>]+)>$/.exec(trimmed);
  if (wrapped) {
    const address = wrapped[2]?.trim().toLowerCase() ?? "";
    const name = wrapped[1]?.trim().replace(/^"|"$/g, "") ?? "";
    if (!isEmailAddress(address) || name.length === 0) {
      return null;
    }
    return { name, address };
  }
  if (!isEmailAddress(trimmed)) {
    return null;
  }
  return { name: "", address: trimmed.toLowerCase() };
}

export function formatMailbox(mailbox: Mailbox): string {
  if (!mailbox.name) {
    return mailbox.address;
  }
  return `${mailbox.name} <${mailbox.address}>`;
}

export function instanceMailbox(env: Pick<AppEnv, "MAIL_FROM_DEFAULT" | "SMTP_FROM" | "MAIL_ALLOWED_DOMAINS">): Mailbox | null {
  const parsed = parseMailbox(env.MAIL_FROM_DEFAULT || env.SMTP_FROM);
  if (!parsed || !domainAllowed(env, parsed.address)) {
    return null;
  }
  return parsed;
}

export function smtpReady(env: Pick<AppEnv, "SMTP_HOST" | "MAIL_FROM_DEFAULT" | "SMTP_FROM" | "MAIL_ALLOWED_DOMAINS">): boolean {
  return env.SMTP_HOST.trim() !== "" && instanceMailbox(env) !== null;
}

export function rejectedDomainMessage(env: Pick<AppEnv, "MAIL_ALLOWED_DOMAINS">): string {
  const domains = allowedMailDomains(env);
  if (domains.length === 0) {
    return "El dominio del remitente no está permitido. No hay dominios autorizados.";
  }
  return `El dominio del remitente no está permitido. Solo se puede enviar desde: ${domains.join(", ")}.`;
}
