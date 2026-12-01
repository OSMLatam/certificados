import { normalizeActivityKey } from "@certificados/shared";

export const PARTICIPANT_FIELDS = ["fullName", "email", "countryCode", "docTypeCode", "docNumber", "activityTitle"] as const;

export type ParticipantField = (typeof PARTICIPANT_FIELDS)[number];

export type ParticipantSnapshot = Record<ParticipantField, string | null>;

export type FieldChange = {
  field: ParticipantField;
  before: string | null;
  after: string | null;
};

export function participantFieldChanges(before: ParticipantSnapshot, after: ParticipantSnapshot): FieldChange[] {
  return PARTICIPANT_FIELDS.flatMap((field) => {
    if (before[field] === after[field]) {
      return [];
    }
    return [{ field, before: before[field], after: after[field] }];
  });
}

export type AuditFieldChange = {
  field: ParticipantField | string;
  before?: string | null;
  after?: string | null;
};

/** Audit metadata names the fields. Email and document keep only a masked value. */
export function auditChangeMetadata(changes: FieldChange[]): { changes: AuditFieldChange[] } {
  return { changes: changes.map((change) => maskAuditChange(change.field, change.before, change.after)) };
}

const RAW_AUDIT_KEYS = ["before", "after", "fullName", "full_name", "email", "docNumber", "doc_number"];

/** Rewrite a stored participant_update. The changes use auditChangeMetadata; other keys stay. */
export function remaskParticipantUpdate(metadata: unknown): Record<string, unknown> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }
  const record = { ...(metadata as Record<string, unknown>) };
  for (const key of RAW_AUDIT_KEYS) {
    delete record[key];
  }
  if (!Array.isArray(record.changes)) {
    return record;
  }
  const changes = record.changes.flatMap(storedChange);
  record.changes = auditChangeMetadata(changes).changes;
  return record;
}

function storedChange(item: unknown): FieldChange[] {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return [];
  }
  const change = item as { field?: unknown; before?: unknown; after?: unknown };
  if (typeof change.field !== "string") {
    return [];
  }
  if (change.field !== "document" && !PARTICIPANT_FIELDS.includes(change.field as ParticipantField)) {
    return [];
  }
  return [
    {
      field: change.field as ParticipantField,
      before: storedValue(change.before),
      after: storedValue(change.after),
    },
  ];
}

function storedValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function redactAuditMetadata(metadata: unknown): Record<string, unknown> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }
  const record = { ...(metadata as Record<string, unknown>) };
  for (const key of ["before", "after", "fullName", "full_name", "email", "docNumber", "doc_number"]) {
    delete record[key];
  }
  if (Array.isArray(record.changes)) {
    record.changes = record.changes.map((item) => redactStoredChange(item));
  }
  return record;
}

export function scrubKnownValues(
  value: unknown,
  secrets: { fullName: string; email: string | null; docNumber: string | null },
): unknown {
  if (typeof value === "string") {
    return replaceSecrets(value, secrets);
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubKnownValues(item, secrets));
  }
  if (value && typeof value === "object") {
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      next[key] = scrubKnownValues(item, secrets);
    }
    return next;
  }
  return value;
}

export function maskAuditEmail(email: string | null): string | null {
  if (!email) {
    return null;
  }
  const at = email.indexOf("@");
  if (at <= 0) {
    return "***";
  }
  return `${email.slice(0, 1)}**@${email.slice(at + 1)}`;
}

export function maskAuditDocument(doc: string | null): string | null {
  if (!doc) {
    return null;
  }
  return `***${doc.slice(-4)}`;
}

function maskAuditChange(field: string, before: string | null, after: string | null): AuditFieldChange {
  if (field === "email") {
    return { field, before: maskAuditEmail(before), after: maskAuditEmail(after) };
  }
  if (field === "docNumber" || field === "document") {
    return { field, before: maskAuditDocument(before), after: maskAuditDocument(after) };
  }
  return { field };
}

function redactStoredChange(item: unknown): AuditFieldChange {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return { field: "" };
  }
  const change = item as { field?: unknown; before?: unknown; after?: unknown };
  const field = typeof change.field === "string" ? change.field : "";
  const before = typeof change.before === "string" ? change.before : change.before === null ? null : null;
  const after = typeof change.after === "string" ? change.after : change.after === null ? null : null;
  if (field === "email" || field === "docNumber" || field === "document") {
    return maskAuditChange(field, before, after);
  }
  return { field };
}

function replaceSecrets(value: string, secrets: { fullName: string; email: string | null; docNumber: string | null }): string {
  let next = value;
  if (secrets.email) {
    next = next.split(secrets.email).join(maskAuditEmail(secrets.email) ?? "***");
  }
  if (secrets.docNumber) {
    next = next.split(secrets.docNumber).join(maskAuditDocument(secrets.docNumber) ?? "***");
  }
  if (secrets.fullName) {
    next = next.split(secrets.fullName).join("Titular suprimido");
  }
  return next;
}

/** Email is not printed on the certificate. Any other change makes a stored PDF stale. */
export function printableParticipantChange(changes: FieldChange[]): boolean {
  return changes.some((change) => change.field !== "email");
}

export type LiveCertificateSlot = {
  id: string;
  roleCode: string;
  activityKey: string;
  activityTitle: string | null;
  status: string;
};

/** Pending and failed certificates that showed the person's activity take the new title. Issued rows stay put. */
export function certificatesRetargeted(
  certificates: LiveCertificateSlot[],
  previousTitle: string | null,
  nextTitle: string | null,
): LiveCertificateSlot[] {
  if (previousTitle === nextTitle) {
    return [];
  }
  const previousKey = normalizeActivityKey(previousTitle ?? "");
  return certificates.filter((certificate) => {
    if (certificate.status !== "pending" && certificate.status !== "failed") {
      return false;
    }
    return normalizeActivityKey(certificate.activityTitle ?? "") === previousKey;
  });
}

export function activityRetargetCollides(
  certificates: LiveCertificateSlot[],
  targets: LiveCertificateSlot[],
  nextTitle: string | null,
): boolean {
  if (targets.length === 0) {
    return false;
  }
  const nextKey = normalizeActivityKey(nextTitle ?? "");
  const targetIds = new Set(targets.map((certificate) => certificate.id));
  const seen = new Set<string>();
  for (const certificate of certificates) {
    if (certificate.status === "revoked") {
      continue;
    }
    const activityKey = targetIds.has(certificate.id) ? nextKey : certificate.activityKey;
    const slot = `${certificate.roleCode}\n${activityKey}`;
    if (seen.has(slot)) {
      return true;
    }
    seen.add(slot);
  }
  return false;
}

export function replacementActivity(
  personTitle: string | null,
  certificate: { roleCode: string; activityTitle: string | null; activityKey: string },
  occupied: Array<{ roleCode: string; activityKey: string }>,
): { activityTitle: string | null; activityKey: string } {
  const activityTitle = personTitle ?? certificate.activityTitle;
  const activityKey = normalizeActivityKey(activityTitle ?? "");
  const collides = occupied.some((slot) => slot.roleCode === certificate.roleCode && slot.activityKey === activityKey);
  if (!collides) {
    return { activityTitle, activityKey };
  }
  return { activityTitle: certificate.activityTitle, activityKey: certificate.activityKey };
}
