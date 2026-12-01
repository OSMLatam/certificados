import { BadRequestException, ForbiddenException, Inject, Injectable, InternalServerErrorException, NotFoundException, Optional } from "@nestjs/common";
import { Prisma, type Certificate } from "@prisma/client";
import {
  createPermalinkSlug,
  isNormalizeStrategy,
  normalizeActivityKey,
  parseParticipantCsv,
  parseParticipantIdentity,
  participantCsvTemplate,
  SLUG_GENERATION_ATTEMPTS,
  type ParticipantCsvRow,
} from "@certificados/shared";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { readRoleCodes, validationFailed } from "../common/http";
import { EventAccess } from "../events/event-access";
import { resolveCertificateTemplate, resolveVenueId } from "../events/event-rules";
import { PrismaService } from "../prisma/prisma.service";
import { ContactConsentService } from "../privacy/contact-consent.service";
import { StorageService } from "../storage/storage.service";
import { ensureEventRoleBadge, revokeEventRoleBadge } from "../badges/badge-sync";
import { planParticipantImport, type ImportIssue } from "./csv-import";
import { normalizeDocument, type StoredDocument } from "./document-rules";
import {
  activityRetargetCollides,
  auditChangeMetadata,
  certificatesRetargeted,
  participantFieldChanges,
  printableParticipantChange,
  replacementActivity,
  type ParticipantSnapshot,
} from "./participant-edit";

export type ParticipantBody = {
  fullName: string;
  email?: string;
  roles: string[];
  venueCode?: string;
  countryCode?: string;
  docTypeCode?: string;
  docNumber?: string;
  activityTitle?: string | null;
};

export type ParticipantUpdate = {
  fullName: string;
  email?: string;
  countryCode?: string;
  docTypeCode?: string;
  docNumber?: string;
  activityTitle?: string | null;
};

const DATA_CORRECTION = "Corrección de datos";

@Injectable()
export class ParticipantsService {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EventAccess) private readonly events: EventAccess,
    @Optional() @Inject(StorageService) private readonly storage?: StorageService,
    @Optional() @Inject(ContactConsentService) private readonly consents?: ContactConsentService,
  ) {}

  async list(eventId: string, page: number, pageSize: number) {
    await this.events.visible(eventId);
    const where = { eventId, erasedAt: null };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.participant.count({ where }),
      this.prisma.participant.findMany({
        where,
        orderBy: [{ fullName: "asc" }, { email: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { certificates: { orderBy: { roleCode: "asc" }, include: { badgeAssertion: { select: { slug: true } } } } },
      }),
    ]);
    return {
      items: rows.map((row) => this.toParticipant(row)),
      meta: { page, pageSize, total },
    };
  }

  async create(eventId: string, body: ParticipantBody, audit?: { adminUserId: string; ipAddress: string | null }) {
    const event = await this.events.visible(eventId);
    const roles = uniqueRoles(body.roles);
    const allowed = new Set(readRoleCodes(event.allowedRoles));
    const outside = roles.filter((role) => !allowed.has(role));
    if (outside.length > 0) {
      throw validationFailed([
        { field: "roles", message: `Roles fuera del evento: ${outside.join(", ")}.` },
      ]);
    }
    const catalog = await this.prisma.role.findMany({
      where: { code: { in: roles }, isActive: true },
      select: { code: true },
    });
    if (catalog.length !== roles.length) {
      throw validationFailed([{ field: "roles", message: "Hay un rol que no está en el catálogo activo." }]);
    }

    const venues = await this.prisma.venue.findMany({
      where: { eventId },
      select: { id: true, code: true },
    });
    const venue = resolveVenueId({ venueCode: body.venueCode, venues });
    if ("error" in venue) {
      throw validationFailed([{ field: "venueCode", message: "Esa sede no existe en el evento." }]);
    }

    const templates = await this.prisma.certificateTemplate.findMany({
      where: { eventId, roleCode: { in: roles } },
      select: { id: true, roleCode: true },
    });
    for (const roleCode of roles) {
      const resolved = resolveCertificateTemplate({
        pregeneratedOnly: event.pregeneratedOnly,
        defaultTemplateId: event.defaultTemplateId,
        roleTemplateId: templates.find((template) => template.roleCode === roleCode)?.id ?? null,
      });
      if ("error" in resolved) {
        throw validationFailed([
          {
            field: "roles",
            message: `No hay plantilla para el rol ${roleCode}. El evento generado no puede reservar ese certificado.`,
          },
        ]);
      }
    }

    const planned = await this.planForEvent(
      event,
      roles.map((role) => ({
        row: 0,
        fullName: body.fullName.trim(),
        email: body.email ?? "",
        countryCode: body.countryCode ?? "",
        docType: body.docTypeCode ?? "",
        docNumber: body.docNumber ?? "",
        role,
        activityTitle: body.activityTitle ?? "",
        venueCode: body.venueCode ?? "",
        contactOptIn: null,
      })),
    );
    if (!planned.ok) {
      throw validationFailed(planned.issues.map((issue) => ({
        field: INDIVIDUAL_FIELDS[issue.field] ?? issue.field,
        message: issue.message,
        ...(issue.value !== undefined ? { value: issue.value } : {}),
      })));
    }
    const person = planned.people[0];
    if (!person || planned.people.length !== 1) {
      throw validationFailed([{ field: "email", message: "No se pudo identificar a la persona." }]);
    }

    const participant = await this.prisma.$transaction(async (tx) => {
      const saved = person.existingId
        ? await tx.participant.update({
            where: { id: person.existingId },
            data: {
              email: person.email,
              activityTitle: person.activityTitle,
              venueId: person.venueId,
              countryCode: person.document?.countryCode ?? null,
              docTypeCode: person.document?.docTypeCode ?? null,
              docNumber: person.document?.docNumber ?? null,
            },
          })
        : await tx.participant.create({
            data: {
              eventId,
              fullName: person.fullName,
              email: person.email,
              activityTitle: person.activityTitle,
              venueId: person.venueId,
              countryCode: person.document?.countryCode ?? null,
              docTypeCode: person.document?.docTypeCode ?? null,
              docNumber: person.document?.docNumber ?? null,
            },
          });

      for (const certificate of person.certificates) {
        await createCertificate(tx, {
          participantId: saved.id,
          eventId,
          roleCode: certificate.roleCode,
          mode: certificate.mode,
          templateId: certificate.templateId,
          venueId: certificate.venueId,
          activityTitle: certificate.activityTitle,
          activityKey: certificate.activityKey,
          badgesEnabled: this.env.BADGES_ENABLED,
        });
      }
      if (person.existingId && person.completedFields.length > 0 && audit) {
        await tx.auditLog.create({
          data: {
            adminUserId: audit.adminUserId,
            action: "participant_update",
            entityType: "participant",
            entityId: saved.id,
            ipAddress: audit.ipAddress,
            metadata: { fields: person.completedFields },
          },
        });
      }
      return tx.participant.findUniqueOrThrow({
        where: { id: saved.id },
        include: { certificates: { orderBy: { roleCode: "asc" }, include: { badgeAssertion: { select: { slug: true } } } } },
      });
    });
    return this.toParticipant(participant);
  }

  async importCsv(eventId: string, bytes: Buffer, filename: string, adminUserId: string, ipAddress: string | null) {
    const event = await this.events.visible(eventId);
    if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
      throw report([{ row: 0, field: "file", message: "Sube un CSV. Las hojas de Excel u ODS no se importan." }]);
    }
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw report([{ row: 0, field: "file", message: "El archivo tiene que estar en UTF-8." }]);
    }
    const parsed = parseParticipantCsv(text);
    if (!parsed.ok) {
      throw report(parsed.issues);
    }

    const planned = await this.planForEvent(event, parsed.rows);
    if (!planned.ok) {
      throw report(planned.issues);
    }

    const imported = await this.prisma.$transaction(async (tx) => {
      let certificates = 0;
      for (const person of planned.people) {
        const saved = person.existingId
          ? await tx.participant.update({
              where: { id: person.existingId },
              data: {
                email: person.email,
                activityTitle: person.activityTitle,
                venueId: person.venueId,
                countryCode: person.document?.countryCode ?? null,
                docTypeCode: person.document?.docTypeCode ?? null,
                docNumber: person.document?.docNumber ?? null,
              },
            })
          : await tx.participant.create({
              data: {
                eventId,
                fullName: person.fullName,
                email: person.email,
                activityTitle: person.activityTitle,
                venueId: person.venueId,
                countryCode: person.document?.countryCode ?? null,
                docTypeCode: person.document?.docTypeCode ?? null,
                docNumber: person.document?.docNumber ?? null,
              },
            });
        for (const certificate of person.certificates) {
          await createCertificate(tx, {
            participantId: saved.id,
            eventId,
            roleCode: certificate.roleCode,
            mode: certificate.mode,
            templateId: certificate.templateId,
            venueId: certificate.venueId,
            activityTitle: certificate.activityTitle,
            activityKey: certificate.activityKey,
            badgesEnabled: this.env.BADGES_ENABLED,
          });
          certificates += 1;
        }
        if (person.existingId && person.completedFields.length > 0) {
          await tx.auditLog.create({
            data: {
              adminUserId,
              action: "participant_update",
              entityType: "participant",
              entityId: saved.id,
              ipAddress,
              metadata: { fields: person.completedFields },
            },
          });
        }
        if (person.contactOptIn && person.email && this.consents) {
          await this.consents.applyChoice(tx, {
            email: person.email,
            accepted: true,
            source: "csv",
            adminUserId,
            ipAddress,
          });
        }
      }
      await tx.auditLog.create({
        data: {
          adminUserId,
          action: "participant_csv_import",
          entityType: "event",
          entityId: eventId,
          ipAddress,
          metadata: { row_count: parsed.rows.length, filename },
        },
      });
      return { rowCount: parsed.rows.length, participantCount: planned.people.length, certificateCount: certificates };
    });
    return imported;
  }

  private async planForEvent(
    event: { id: string; allowedRoles: Prisma.JsonValue; pregeneratedOnly: boolean; defaultTemplateId: string | null },
    rows: ParticipantCsvRow[],
  ) {
    const roles = [...new Set(rows.map((row) => row.role.trim().toLowerCase()).filter((role) => role.length > 0))];
    const [catalog, venues, templates, identity, existing] = await Promise.all([
      this.prisma.role.findMany({ where: { code: { in: roles }, isActive: true }, select: { code: true } }),
      this.prisma.venue.findMany({ where: { eventId: event.id }, select: { id: true, code: true } }),
      this.prisma.certificateTemplate.findMany({
        where: { eventId: event.id, roleCode: { not: null } },
        select: { id: true, roleCode: true },
      }),
      this.prisma.countryIdentityConfig.findMany(),
      this.prisma.participant.findMany({
        where: { eventId: event.id },
        include: { certificates: { select: { roleCode: true, status: true, activityKey: true, activityTitle: true } } },
      }),
    ]);
    return planParticipantImport({
      instance: this.env.INSTANCE,
      rows,
      allowedRoles: new Set(readRoleCodes(event.allowedRoles)),
      activeRoles: new Set(catalog.map((role) => role.code)),
      venues,
      pregeneratedOnly: event.pregeneratedOnly,
      defaultTemplateId: event.defaultTemplateId,
      roleTemplateIds: new Map(
        templates.flatMap((template) => (template.roleCode ? [[template.roleCode, template.id] as const] : [])),
      ),
      identityRules: new Map(
        identity.flatMap((rule) =>
          isNormalizeStrategy(rule.normalize)
            ? [[`${rule.countryCode.trim()}|${rule.docTypeCode}`, { normalize: rule.normalize, validationRegex: rule.validationRegex }] as const]
            : [],
        ),
      ),
      existing: existing.map((person) => ({
        id: person.id,
        email: person.email,
        fullName: person.fullName,
        activityTitle: person.activityTitle,
        venueId: person.venueId,
        erasedAt: person.erasedAt,
        countryCode: person.countryCode,
        docTypeCode: person.docTypeCode,
        docNumber: person.docNumber,
        liveCertificates: person.certificates
          .filter((certificate) => certificate.status !== "revoked")
          .map((certificate) => ({
            roleCode: certificate.roleCode,
            activityKey: certificate.activityKey,
            activityTitle: certificate.activityTitle,
          })),
      })),
    });
  }

  async update(
    eventId: string,
    participantId: string,
    body: ParticipantUpdate,
    audit: { adminUserId: string; ipAddress: string | null },
  ) {
    const event = await this.events.visible(eventId);
    await this.assertCanEdit(event, audit.adminUserId);
    const current = await this.prisma.participant.findFirst({
      where: { id: participantId, eventId, erasedAt: null },
      include: { certificates: { include: { storedFile: true, badgeAssertion: { select: { slug: true } } } } },
    });
    if (!current) {
      throw new NotFoundException();
    }
    const next = await this.validatedIdentity(eventId, participantId, body, current.activityTitle);
    const before = participantSnapshot(current);
    const after = participantSnapshot(next);
    const changes = participantFieldChanges(before, after);
    if (changes.length === 0) {
      return this.toParticipant(current);
    }
    const targets = certificatesRetargeted(current.certificates, before.activityTitle, after.activityTitle);
    if (activityRetargetCollides(current.certificates, targets, after.activityTitle)) {
      throw validationFailed([
        { field: "activityTitle", message: "Ese título de actividad choca con otro certificado vigente de la misma persona." },
      ]);
    }
    const discard = printableParticipantChange(changes)
      ? current.certificates.filter(
          (certificate) => certificate.status === "pending" && certificate.mode === "pregenerated" && certificate.storedFile,
        )
      : [];
    const nextKey = normalizeActivityKey(after.activityTitle ?? "");
    let saved;
    try {
      saved = await this.prisma.$transaction(async (tx) => {
        await tx.participant.update({
          where: { id: current.id },
          data: {
            fullName: after.fullName ?? current.fullName,
            email: after.email,
            countryCode: after.countryCode,
            docTypeCode: after.docTypeCode,
            docNumber: after.docNumber,
            activityTitle: after.activityTitle,
          },
        });
        if (changes.some((change) => change.field === "fullName")) {
          await tx.badgeAssertion.updateMany({
            where: { certificate: { participantId: current.id }, status: "pending" },
            data: { recipientName: after.fullName ?? current.fullName },
          });
        }
        for (const certificate of targets) {
          await tx.certificate.update({
            where: { id: certificate.id },
            data: { activityTitle: after.activityTitle, activityKey: nextKey },
          });
        }
        for (const certificate of discard) {
          if (!certificate.storedFile) {
            continue;
          }
          await tx.certificate.update({ where: { id: certificate.id }, data: { storedFileId: null } });
          await tx.storedFile.delete({ where: { id: certificate.storedFile.id } });
        }
        await tx.auditLog.create({
          data: {
            adminUserId: audit.adminUserId,
            action: "participant_update",
            entityType: "participant",
            entityId: current.id,
            ipAddress: audit.ipAddress,
            metadata: auditChangeMetadata(changes),
          },
        });
        return tx.participant.findUniqueOrThrow({
          where: { id: current.id },
          include: { certificates: { orderBy: { roleCode: "asc" }, include: { badgeAssertion: { select: { slug: true } } } } },
        });
      });
    } catch (error) {
      if (isUniqueEmail(error)) {
        throw validationFailed([{ field: "email", message: "Ese correo ya está en este evento." }]);
      }
      if (isActivityIndex(error)) {
        throw validationFailed([
          { field: "activityTitle", message: "Ese título de actividad choca con otro certificado vigente de la misma persona." },
        ]);
      }
      throw error;
    }
    for (const certificate of discard) {
      const key = certificate.storedFile?.storageKey;
      if (key) {
        await this.storage?.delete(key).catch(() => undefined);
      }
    }
    return this.toParticipant(saved);
  }

  async reissue(eventId: string, participantId: string, audit: { adminUserId: string; ipAddress: string | null }) {
    const event = await this.events.visible(eventId);
    await this.assertCanEdit(event, audit.adminUserId);
    const person = await this.prisma.participant.findFirst({
      where: { id: participantId, eventId, erasedAt: null },
      include: { certificates: true },
    });
    if (!person) {
      throw new NotFoundException();
    }
    const issued = person.certificates.filter((certificate) => certificate.status === "issued");
    if (issued.length === 0) {
      throw validationFailed([{ field: "certificates", message: "No hay certificados emitidos para reemitir." }]);
    }
    const when = new Date();
    const saved = await this.prisma.$transaction(async (tx) => {
      const occupied = person.certificates
        .filter((certificate) => certificate.status !== "revoked" && certificate.status !== "issued")
        .map((certificate) => ({ roleCode: certificate.roleCode, activityKey: certificate.activityKey }));
      for (const certificate of issued) {
        const activity = replacementActivity(person.activityTitle, certificate, occupied);
        await tx.certificate.update({
          where: { id: certificate.id },
          data: { status: "revoked", revokedAt: when, revokeReason: DATA_CORRECTION },
        });
        await revokeEventRoleBadge(tx, certificate.id, DATA_CORRECTION, when);
        const created = await createCertificate(tx, {
          participantId: person.id,
          eventId,
          roleCode: certificate.roleCode,
          mode: certificate.mode,
          templateId: certificate.templateId,
          venueId: certificate.venueId,
          activityTitle: activity.activityTitle,
          activityKey: activity.activityKey,
          badgesEnabled: this.env.BADGES_ENABLED,
        });
        await tx.certificate.update({
          where: { id: certificate.id },
          data: { replacedById: created.id },
        });
        occupied.push({ roleCode: certificate.roleCode, activityKey: activity.activityKey });
        await tx.auditLog.create({
          data: {
            adminUserId: audit.adminUserId,
            action: "certificate_revoke",
            entityType: "certificate",
            entityId: certificate.id,
            ipAddress: audit.ipAddress,
            metadata: { revoke_reason: DATA_CORRECTION, replaced_by: created.slug },
          },
        });
      }
      return tx.participant.findUniqueOrThrow({
        where: { id: person.id },
        include: { certificates: { orderBy: { roleCode: "asc" }, include: { badgeAssertion: { select: { slug: true } } } } },
      });
    });
    return { ...this.toParticipant(saved), reissued: issued.length };
  }

  async templateCsv(eventId: string): Promise<string> {
    await this.events.visible(eventId);
    return participantCsvTemplate();
  }

  private async assertCanEdit(event: { createdById: string }, adminUserId: string): Promise<void> {
    const actor = await this.prisma.adminUser.findUnique({ where: { id: adminUserId } });
    const ownEvent = actor?.role === "editor" && event.createdById === actor.id;
    if (!actor?.isActive || (actor.role !== "admin" && !ownEvent)) {
      throw new ForbiddenException();
    }
  }

  private async validatedIdentity(
    eventId: string,
    participantId: string,
    body: ParticipantUpdate,
    previousActivityTitle: string | null,
  ) {
    const identity = parseParticipantIdentity({
      email: body.email,
      countryCode: body.countryCode,
      docTypeCode: body.docTypeCode,
      docNumber: body.docNumber,
    });
    if (!identity.ok) {
      throw validationFailed(identity.issues.map((issue) => ({ field: issue.field, message: issue.message })));
    }
    let document: StoredDocument | null = null;
    if (identity.document) {
      const rule = await this.prisma.countryIdentityConfig.findUnique({
        where: {
          countryCode_docTypeCode: {
            countryCode: identity.document.countryCode,
            docTypeCode: identity.document.docTypeCode,
          },
        },
      });
      const normalized = normalizeDocument(
        identity.document,
        rule && isNormalizeStrategy(rule.normalize) ? { normalize: rule.normalize, validationRegex: rule.validationRegex } : null,
      );
      if (!normalized.ok) {
        throw validationFailed([{ field: normalized.field, message: normalized.message }]);
      }
      document = normalized.value;
    }
    if (identity.email) {
      const taken = await this.prisma.participant.findFirst({
        where: { eventId, email: identity.email, NOT: { id: participantId } },
      });
      if (taken) {
        throw validationFailed([
          {
            field: "email",
            message: taken.erasedAt ? "Ese correo pertenece a un participante suprimido." : "Ese correo ya está en este evento.",
          },
        ]);
      }
    }
    if (document) {
      const taken = await this.prisma.participant.findFirst({
        where: {
          eventId,
          countryCode: document.countryCode,
          docTypeCode: document.docTypeCode,
          docNumber: document.docNumber,
          NOT: { id: participantId },
        },
      });
      if (taken) {
        throw validationFailed([
          {
            field: "docNumber",
            message: taken.erasedAt ? "Ese documento pertenece a un participante suprimido." : "Ese documento ya está en este evento.",
          },
        ]);
      }
    }
    const activityTitle =
      body.activityTitle === undefined ? previousActivityTitle : body.activityTitle?.trim() || null;
    return {
      fullName: body.fullName.trim(),
      email: identity.email,
      countryCode: document?.countryCode ?? null,
      docTypeCode: document?.docTypeCode ?? null,
      docNumber: document?.docNumber ?? null,
      activityTitle,
    };
  }

  private toParticipant(row: {
    id: string;
    eventId: string;
    fullName: string;
    email: string | null;
    activityTitle: string | null;
    countryCode: string | null;
    docTypeCode: string | null;
    docNumber: string | null;
    venueId: string | null;
    createdAt: Date;
    certificates: Array<Certificate & { badgeAssertion?: { slug: string } | null }>;
  }) {
    return {
      id: row.id,
      eventId: row.eventId,
      fullName: row.fullName,
      email: row.email,
      activityTitle: row.activityTitle,
      countryCode: row.countryCode?.trim() ?? null,
      docTypeCode: row.docTypeCode,
      docNumber: row.docNumber,
      venueId: row.venueId,
      createdAt: row.createdAt.toISOString(),
      certificates: row.certificates.map((certificate) => ({
        id: certificate.id,
        roleCode: certificate.roleCode,
        slug: certificate.slug,
        activityTitle: certificate.activityTitle,
        status: certificate.status,
        issueAttempts: certificate.issueAttempts,
        mode: certificate.mode,
        templateId: certificate.templateId,
        venueId: certificate.venueId,
        hasFile: certificate.storedFileId !== null,
        badgeSlug: certificate.badgeAssertion?.slug ?? null,
      })),
    };
  }
}

function report(issues: ImportIssue[]): BadRequestException {
  const shown = issues.slice(0, 100).map((issue) => ({
    field: issue.field,
    message: issue.message,
    ...(issue.row > 0 ? { row: issue.row } : {}),
    ...(issue.value !== undefined ? { value: issue.value } : {}),
  }));
  if (issues.length > shown.length) {
    shown.push({ field: "file", message: `Hay ${issues.length} errores. Se muestran los primeros 100.` });
  }
  return validationFailed(shown);
}

function uniqueRoles(roles: string[]): string[] {
  const unique = [...new Set(roles)];
  if (unique.length !== roles.length) {
    throw validationFailed([{ field: "roles", message: "Los roles del alta vienen repetidos." }]);
  }
  return unique;
}

const INDIVIDUAL_FIELDS: Record<string, string> = {
  full_name: "fullName",
  doc_number: "docNumber",
  doc_type: "docTypeCode",
  country_code: "countryCode",
  role: "roles",
  venue_code: "venueCode",
  activity_title: "activityTitle",
};

async function createCertificate(
  tx: Prisma.TransactionClient,
  input: {
    participantId: string;
    eventId: string;
    roleCode: string;
    mode: "generated" | "pregenerated";
    templateId: string | null;
    venueId: string | null;
    activityTitle: string | null;
    activityKey: string;
    badgesEnabled: boolean;
  },
): Promise<{ id: string; slug: string }> {
  for (let attempt = 0; attempt < SLUG_GENERATION_ATTEMPTS; attempt += 1) {
    try {
      const created = await tx.certificate.create({
        data: {
          participantId: input.participantId,
          eventId: input.eventId,
          roleCode: input.roleCode,
          slug: createPermalinkSlug(),
          status: "pending",
          mode: input.mode,
          templateId: input.templateId,
          venueId: input.venueId,
          activityTitle: input.activityTitle,
          activityKey: input.activityKey,
        },
      });
      if (input.badgesEnabled) {
        await ensureEventRoleBadge(tx, created.id);
      }
      return { id: created.id, slug: created.slug };
    } catch (error) {
      if (!isSlugCollision(error) || attempt === SLUG_GENERATION_ATTEMPTS - 1) {
        if (isSlugCollision(error)) {
          throw new InternalServerErrorException({
            statusCode: 500,
            error: "Internal Server Error",
            message: "SLUG_COLLISION",
          });
        }
        throw error;
      }
    }
  }
  throw new InternalServerErrorException({
    statusCode: 500,
    error: "Internal Server Error",
    message: "SLUG_COLLISION",
  });
}

function participantSnapshot(person: {
  fullName: string;
  email: string | null;
  countryCode: string | null;
  docTypeCode: string | null;
  docNumber: string | null;
  activityTitle: string | null;
}): ParticipantSnapshot {
  const country = person.countryCode?.trim() ?? "";
  return {
    fullName: person.fullName,
    email: person.email,
    countryCode: country.length > 0 ? country : null,
    docTypeCode: person.docTypeCode,
    docNumber: person.docNumber,
    activityTitle: person.activityTitle,
  };
}

function isUniqueEmail(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
    return false;
  }
  const target = String(error.meta?.target ?? "");
  return target.includes("email");
}

function isActivityIndex(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
    return false;
  }
  const target = String(error.meta?.target ?? "");
  return target.includes("activity");
}

function isSlugCollision(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
    return false;
  }
  const target = String(error.meta?.target ?? "");
  return target.includes("slug");
}
