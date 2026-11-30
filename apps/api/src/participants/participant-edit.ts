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
