import { Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { revokeEventRoleBadge } from "../badges/badge-sync";
import { ContactConsentService } from "../privacy/contact-consent.service";
import { redactAuditMetadata, scrubKnownValues } from "./participant-edit";

@Injectable()
export class EraseService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Optional() @Inject(ContactConsentService) private readonly consents?: ContactConsentService,
  ) {}

  async erase(adminUserId: string, participantId: string, ipAddress: string | null): Promise<{ id: string }> {
    const keys = await this.prisma.$transaction(async (tx) => {
      const person = await tx.participant.findUnique({
        where: { id: participantId },
        include: { certificates: { include: { storedFile: true } } },
      });
      if (!person || person.erasedAt) {
        return null;
      }
      const when = new Date();
      const storageKeys = person.certificates.flatMap((certificate) =>
        certificate.storedFile ? [certificate.storedFile.storageKey] : [],
      );
      const certificateIds = person.certificates.map((certificate) => certificate.id);
      if (certificateIds.length > 0) {
        await tx.permalinkAccessLog.deleteMany({ where: { certificateId: { in: certificateIds } } });
      }
      for (const certificate of person.certificates) {
        await tx.certificate.update({
          where: { id: certificate.id },
          data: {
            status: "revoked",
            revokedAt: certificate.revokedAt ?? when,
            revokeReason: "data_erasure",
          },
        });
        if (certificate.status !== "revoked") {
          await revokeEventRoleBadge(tx, certificate.id, "data_erasure", when);
          await tx.auditLog.create({
            data: {
              adminUserId,
              action: "certificate_revoke",
              entityType: "certificate",
              entityId: certificate.id,
              ipAddress,
              metadata: { reason: "data_erasure" },
            },
          });
        }
      }
      if (certificateIds.length > 0) {
        await tx.badgeAssertion.updateMany({
          where: { certificateId: { in: certificateIds } },
          data: { recipientName: "" },
        });
      }
      if (this.consents) {
        await this.consents.eraseEmail(tx, person.email);
      }
      await unlinkOsmEmail(tx, person.email);
      await scrubParticipantAudit(tx, person, certificateIds);
      await tx.participant.update({
        where: { id: person.id },
        data: {
          fullName: "Titular suprimido",
          email: `erased-${person.id}@erased.invalid`,
          countryCode: null,
          docTypeCode: null,
          docNumber: null,
          activityTitle: null,
          erasedAt: when,
          erasedById: adminUserId,
        },
      });
      await tx.auditLog.create({
        data: {
          adminUserId,
          action: "participant_erase",
          entityType: "participant",
          entityId: person.id,
          ipAddress,
          metadata: { certificate_count: certificateIds.length },
        },
      });
      return storageKeys;
    });
    if (!keys) {
      throw new NotFoundException();
    }
    for (const key of keys) {
      await this.storage.delete(key).catch(() => undefined);
    }
    return { id: participantId };
  }
}

async function unlinkOsmEmail(tx: Prisma.TransactionClient, email: string | null): Promise<void> {
  const normalized = email?.trim().toLowerCase() ?? "";
  if (!normalized) {
    return;
  }
  const profiles = await tx.osmProfile.findMany({
    where: { email: { equals: normalized, mode: "insensitive" } },
    select: { id: true },
  });
  if (profiles.length > 0) {
    await tx.osmProfile.updateMany({
      where: { id: { in: profiles.map((profile) => profile.id) } },
      data: { email: null, linkedAt: null },
    });
    await tx.osmEmailLinkCode.deleteMany({ where: { osmProfileId: { in: profiles.map((profile) => profile.id) } } });
  }
  await tx.osmEmailLinkCode.deleteMany({ where: { email: { equals: normalized, mode: "insensitive" } } });
}

async function scrubParticipantAudit(
  tx: Prisma.TransactionClient,
  person: { id: string; fullName: string; email: string | null; docNumber: string | null },
  certificateIds: string[],
): Promise<void> {
  const secrets = { fullName: person.fullName, email: person.email, docNumber: person.docNumber };
  const rows = await tx.auditLog.findMany({
    where: {
      OR: [
        { entityType: "participant", entityId: person.id },
        ...(certificateIds.length > 0 ? [{ entityType: "certificate" as const, entityId: { in: certificateIds } }] : []),
      ],
    },
  });
  for (const row of rows) {
    const redacted = scrubKnownValues(redactAuditMetadata(row.metadata), secrets);
    await tx.auditLog.update({
      where: { id: row.id },
      data: { metadata: redacted as Prisma.InputJsonValue },
    });
  }
}
