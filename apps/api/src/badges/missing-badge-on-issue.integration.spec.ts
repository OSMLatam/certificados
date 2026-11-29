import "reflect-metadata";
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { config as loadDotenv } from "dotenv";
import { minimalCertificateLayout } from "@certificados/shared";
import { loadEnv } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { PdfService } from "../pdf/pdf.service";
import { EventAccess } from "../events/event-access";
import { EventsService } from "../events/events.service";
import { ParticipantsService } from "../participants/participants.service";
import { IssueService } from "../certificates/issue.service";

loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
const env = loadEnv();

describe("issue creates the event badge when the row is missing", () => {
  const prisma = new PrismaService();
  const storage = new StorageService(env);
  const pdf = new PdfService(env);
  const access = new EventAccess(prisma);
  const events = new EventsService(prisma, access);
  const participants = new ParticipantsService(env, prisma, access);
  const issue = new IssueService(env, prisma, storage, pdf);

  it("creates the badge inside the same transaction for generated and pregenerated certificates", { timeout: 120_000 }, async () => {
    const stamp = Date.now();
    let eventId = "";
    let adminId = "";
    try {
      await storage.ping();
      const admin = await prisma.adminUser.create({
        data: { osmId: BigInt(stamp), osmUsername: `missing-badge-${stamp}`, role: "admin" },
      });
      adminId = admin.id;
      const draft = await events.create(admin.id, {
        name: "Sin insignia",
        year: 2026,
        startDate: "2026-11-28",
        countryCode: "CO",
        allowedRoles: ["asistente", "voluntario"],
      });
      eventId = draft.id;
      const template = await prisma.certificateTemplate.create({
        data: { eventId, roleCode: null, name: "General", layout: minimalCertificateLayout() },
      });
      await prisma.event.update({ where: { id: eventId }, data: { defaultTemplateId: template.id, status: "active" } });
      const created = await participants.create(eventId, {
        fullName: "Ada Lovelace",
        email: `missing-badge-${stamp}@example.org`,
        roles: ["asistente", "voluntario"],
      });
      const generated = created.certificates.find((certificate) => certificate.roleCode === "asistente");
      const pregenerated = created.certificates.find((certificate) => certificate.roleCode === "voluntario");
      assert.ok(generated && pregenerated);

      await prisma.badgeAssertion.deleteMany({ where: { certificateId: { in: [generated.id, pregenerated.id] } } });
      const fileBody = Buffer.from("%PDF-1.4\n% pregenerated\n");
      const storageKey = `tests/missing-badge-${stamp}.pdf`;
      await storage.put(storageKey, fileBody, "application/pdf");
      const stored = await prisma.storedFile.create({
        data: {
          storageKey,
          mimeType: "application/pdf",
          byteSize: BigInt(fileBody.length),
          checksumSha256: "b".repeat(64),
        },
      });
      await prisma.certificate.update({
        where: { id: pregenerated.id },
        data: { mode: "pregenerated", storedFileId: stored.id, templateId: null },
      });

      const issuedGenerated = await issue.metadata(generated.slug, "missing-badge-spec", undefined);
      const issuedPregenerated = await issue.metadata(pregenerated.slug, "missing-badge-spec", undefined);
      assert.equal(issuedGenerated.status, "issued");
      assert.equal(issuedPregenerated.status, "issued");
      const badges = await prisma.badgeAssertion.findMany({
        where: { certificateId: { in: [generated.id, pregenerated.id] } },
        orderBy: { recipientName: "asc" },
      });
      assert.equal(badges.length, 2);
      assert.deepEqual(
        badges.map((badge) => badge.status),
        ["issued", "issued"],
      );
      assert.equal(issuedGenerated.badgeSlug, badges.find((badge) => badge.certificateId === generated.id)?.slug);
      assert.equal(issuedPregenerated.badgeSlug, badges.find((badge) => badge.certificateId === pregenerated.id)?.slug);
    } finally {
      if (eventId) {
        const certificates = await prisma.certificate.findMany({ where: { eventId }, include: { storedFile: true } });
        for (const certificate of certificates) {
          if (certificate.storedFile) {
            await storage.delete(certificate.storedFile.storageKey).catch(() => undefined);
          }
        }
        const fileIds = certificates.flatMap((certificate) => (certificate.storedFileId ? [certificate.storedFileId] : []));
        await prisma.badgeAssertion.deleteMany({ where: { certificateId: { in: certificates.map((certificate) => certificate.id) } } });
        await prisma.certificate.deleteMany({ where: { eventId } });
        await prisma.storedFile.deleteMany({ where: { id: { in: fileIds } } });
        await prisma.badgeClass.deleteMany({ where: { eventId } });
        await prisma.participant.deleteMany({ where: { eventId } });
        await prisma.event.update({ where: { id: eventId }, data: { defaultTemplateId: null } }).catch(() => undefined);
        await prisma.certificateTemplate.deleteMany({ where: { eventId } });
        await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: eventId }, { adminUserId: adminId }] } });
        await prisma.event.delete({ where: { id: eventId } }).catch(() => undefined);
      }
      if (adminId) {
        await prisma.adminUser.delete({ where: { id: adminId } }).catch(() => undefined);
      }
      await pdf.onModuleDestroy();
      await prisma.$disconnect();
    }
  });
});
