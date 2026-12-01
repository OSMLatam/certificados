import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { maskAuditEmail } from "../participants/participant-edit";
import { PrismaService } from "../prisma/prisma.service";
import { CONTACT_CONSENT_VERSION, contactDecisionLabel, contactSourceLabel, csvCell, type ContactSource } from "./contact-consent";

export type ContactView = { accepted: boolean; acceptedOn: string | null };

@Injectable()
export class ContactConsentService {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async view(email: string | null): Promise<ContactView> {
    if (!email) {
      return { accepted: false, acceptedOn: null };
    }
    const row = await this.prisma.contactConsent.findUnique({ where: { email } });
    if (!row?.accepted) {
      return { accepted: false, acceptedOn: null };
    }
    return { accepted: true, acceptedOn: contactDecisionLabel(row.decidedAt) };
  }

  async applyChoice(
    tx: Prisma.TransactionClient,
    input: {
      email: string;
      accepted: boolean;
      source: ContactSource;
      adminUserId: string | null;
      ipAddress: string | null;
    },
  ): Promise<void> {
    const email = input.email.trim().toLowerCase();
    const existing = await tx.contactConsent.findUnique({ where: { email } });
    if (input.accepted) {
      if (existing?.accepted) {
        return;
      }
      const now = new Date();
      const row = existing
        ? await tx.contactConsent.update({
            where: { id: existing.id },
            data: {
              accepted: true,
              decidedAt: now,
              textVersion: CONTACT_CONSENT_VERSION,
              source: input.source,
              instance: this.env.INSTANCE,
            },
          })
        : await tx.contactConsent.create({
            data: {
              email,
              accepted: true,
              decidedAt: now,
              textVersion: CONTACT_CONSENT_VERSION,
              source: input.source,
              instance: this.env.INSTANCE,
            },
          });
      await this.audit(tx, row.id, email, true, input);
      return;
    }
    if (!existing?.accepted) {
      return;
    }
    const row = await tx.contactConsent.update({
      where: { id: existing.id },
      data: { accepted: false, decidedAt: new Date() },
    });
    await this.audit(tx, row.id, email, false, input);
  }

  async choose(
    email: string,
    accepted: boolean,
    source: ContactSource,
    adminUserId: string | null,
    ipAddress: string | null,
  ): Promise<void> {
    await this.prisma.$transaction((tx) => this.applyChoice(tx, { email, accepted, source, adminUserId, ipAddress }));
  }

  async eraseEmail(tx: Prisma.TransactionClient, email: string | null): Promise<void> {
    if (!email) {
      return;
    }
    await tx.contactConsent.deleteMany({ where: { email } });
  }

  async exportCsv(adminUserId: string, ipAddress: string | null): Promise<string> {
    const rows = await this.prisma.contactConsent.findMany({
      where: { accepted: true, instance: this.env.INSTANCE },
      orderBy: { decidedAt: "asc" },
    });
    const emails = rows.map((row) => row.email);
    const names = await this.namesFor(emails);
    const lines = ["correo;nombre;fecha;origen"];
    for (const row of rows) {
      lines.push(
        [csvCell(row.email), csvCell(names.get(row.email) ?? ""), csvCell(contactDecisionLabel(row.decidedAt)), csvCell(contactSourceLabel(row.source))].join(";"),
      );
    }
    await this.prisma.auditLog.create({
      data: {
        adminUserId,
        action: "contact_consent_export",
        entityType: "contact_consent",
        entityId: adminUserId,
        ipAddress,
        metadata: { count: rows.length },
      },
    });
    return `\uFEFF${lines.join("\n")}\n`;
  }

  private async namesFor(emails: string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    if (emails.length === 0) {
      return names;
    }
    const people = await this.prisma.participant.findMany({
      where: { email: { in: emails }, erasedAt: null },
      select: { email: true, fullName: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
    for (const person of people) {
      if (person.email && !names.has(person.email)) {
        names.set(person.email, person.fullName);
      }
    }
    const profiles = await this.prisma.osmProfile.findMany({
      where: { email: { in: emails } },
      select: { email: true, osmUsername: true },
    });
    for (const profile of profiles) {
      if (profile.email && !names.has(profile.email)) {
        names.set(profile.email, profile.osmUsername);
      }
    }
    return names;
  }

  private async audit(
    tx: Prisma.TransactionClient,
    id: string,
    email: string,
    accepted: boolean,
    input: { source: ContactSource; adminUserId: string | null; ipAddress: string | null },
  ): Promise<void> {
    await tx.auditLog.create({
      data: {
        adminUserId: input.adminUserId,
        action: "contact_consent_change",
        entityType: "contact_consent",
        entityId: id,
        ipAddress: input.ipAddress,
        metadata: {
          accepted,
          source: input.source,
          textVersion: CONTACT_CONSENT_VERSION,
          email: maskAuditEmail(email),
        },
      },
    });
  }
}
