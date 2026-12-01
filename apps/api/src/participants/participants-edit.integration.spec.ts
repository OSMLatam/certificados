import "reflect-metadata";
import path from "node:path";
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { config as loadDotenv } from "dotenv";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { loadEnv } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { PdfService } from "../pdf/pdf.service";
import { EventAccess } from "../events/event-access";
import { EventsService } from "../events/events.service";
import { EraseService } from "./erase.service";
import { ParticipantsService } from "./participants.service";
import { IssueService } from "../certificates/issue.service";
import { SearchService } from "../certificates/search.service";

loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
const env = loadEnv();

describe("participant edit", () => {
  const prisma = new PrismaService();
  const access = new EventAccess(prisma);
  const events = new EventsService(prisma, access);
  const deletedKeys: string[] = [];
  const storage = { delete: async (key: string) => { deletedKeys.push(key); } } as StorageService;
  const participants = new ParticipantsService(env, prisma, access, storage);
  const erase = new EraseService(prisma, storage);
  const issue = new IssueService(env, prisma, new StorageService(env), new PdfService(env));
  const search = new SearchService(env, prisma);
  const eventIds: string[] = [];
  const adminIds: string[] = [];

  after(async () => {
    for (const eventId of eventIds) {
      await removeEvent(prisma, eventId).catch(() => undefined);
    }
    if (adminIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { adminUserId: { in: adminIds } } });
      await prisma.adminUser.deleteMany({ where: { id: { in: adminIds } } });
    }
    await prisma.$disconnect();
  });

  it("corrects a name, audits changed fields without personal data, and drops a pregenerated file", async () => {
    deletedKeys.length = 0;
    const admin = await adminUser(prisma, adminIds, "edit-admin");
    const eventId = await readyEvent(events, prisma, admin.id, eventIds);
    try {
      const person = await participants.create(eventId, {
        fullName: "Ana Quetama",
        email: `ana-${admin.osmId}@example.org`,
        roles: ["asistente", "voluntario"],
        activityTitle: "Mapatón",
      });
      const issued = person.certificates.find((certificate) => certificate.roleCode === "asistente");
      const pending = person.certificates.find((certificate) => certificate.roleCode === "voluntario");
      assert.ok(issued && pending);
      await prisma.certificate.update({ where: { id: issued.id }, data: { status: "issued" } });
      await prisma.badgeAssertion.updateMany({
        where: { certificateId: issued.id },
        data: { status: "issued", issuedAt: new Date(), recipientName: "Ana Quetama" },
      });
      const storageKey = `certs/edit-${admin.osmId}.pdf`;
      const file = await prisma.storedFile.create({
        data: { storageKey, mimeType: "application/pdf", byteSize: 4, checksumSha256: "ab".repeat(32) },
      });
      await prisma.certificate.update({
        where: { id: pending.id },
        data: { mode: "pregenerated", storedFileId: file.id },
      });

      const saved = await participants.update(
        eventId,
        person.id,
        {
          fullName: "Ana Quetamá",
          email: `otra-${admin.osmId}@example.org`,
          countryCode: "CO",
          docTypeCode: "CC",
          docNumber: "1234567890",
          activityTitle: "Mapatón",
        },
        { adminUserId: admin.id, ipAddress: "127.0.0.1" },
      );
      assert.equal(saved.fullName, "Ana Quetamá");
      const issuedRow = await prisma.certificate.findUniqueOrThrow({ where: { id: issued.id } });
      assert.equal(issuedRow.status, "issued");
      assert.equal(issuedRow.activityTitle, "Mapatón");
      assert.equal(issuedRow.revokeReason, null);
      const pendingRow = await prisma.certificate.findUniqueOrThrow({ where: { id: pending.id } });
      assert.equal(pendingRow.status, "pending");
      assert.equal(pendingRow.storedFileId, null);
      const pendingView = saved.certificates.find((certificate) => certificate.id === pending.id);
      assert.equal(pendingView?.hasFile, false);
      assert.equal(pendingView?.mode, "pregenerated");
      assert.equal(await prisma.storedFile.findUnique({ where: { id: file.id } }), null);
      assert.deepEqual(deletedKeys, [storageKey]);

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: person.id, action: "participant_update" },
        orderBy: { createdAt: "desc" },
      });
      assert.equal(audit?.adminUserId, admin.id);
      assert.ok(audit?.createdAt instanceof Date);
      const changes = (audit?.metadata as { changes?: { field: string; before?: string | null; after?: string | null }[] }).changes ?? [];
      assert.deepEqual(changes, [
        { field: "fullName" },
        { field: "email", before: "a**@example.org", after: "o**@example.org" },
        { field: "countryCode" },
        { field: "docTypeCode" },
        { field: "docNumber", before: null, after: "***7890" },
      ]);
      const issuedBadge = await prisma.badgeAssertion.findUniqueOrThrow({ where: { certificateId: issued.id } });
      assert.equal(issuedBadge.recipientName, "Ana Quetama");
      assert.equal(issuedBadge.status, "issued");
      const pendingBadge = await prisma.badgeAssertion.findUniqueOrThrow({ where: { certificateId: pending.id } });
      assert.equal(pendingBadge.recipientName, "Ana Quetamá");
      assert.equal(pendingBadge.status, "pending");

      const dumped = JSON.stringify(audit?.metadata);
      assert.equal(dumped.includes("Quetama"), false);
      assert.equal(dumped.includes(`ana-${admin.osmId}`), false);
      assert.equal(dumped.includes("1234567890"), false);

      await prisma.auditLog.create({
        data: {
          adminUserId: admin.id,
          action: "participant_update",
          entityType: "participant",
          entityId: person.id,
          metadata: {
            changes: [
              { field: "fullName", before: "Ana Quetama", after: "Ana Quetamá" },
              { field: "email", before: `ana-${admin.osmId}@example.org`, after: `otra-${admin.osmId}@example.org` },
              { field: "docNumber", before: null, after: "1234567890" },
            ],
          },
        },
      });
      await erase.erase(admin.id, person.id, "127.0.0.1");
      const logs = await prisma.auditLog.findMany({ where: { entityId: person.id } });
      const afterErase = JSON.stringify(logs);
      assert.equal(afterErase.includes("Quetama"), false);
      assert.equal(afterErase.includes(`ana-${admin.osmId}`), false);
      assert.equal(afterErase.includes(`otra-${admin.osmId}`), false);
      assert.equal(afterErase.includes("1234567890"), false);
    } finally {
      await removeEvent(prisma, eventId);
    }
  });

  it("rejects a duplicate email and an invalid document", async () => {
    const admin = await adminUser(prisma, adminIds, "edit-dup");
    const eventId = await readyEvent(events, prisma, admin.id, eventIds);
    try {
      const first = await participants.create(eventId, {
        fullName: "Ana Quetama",
        email: `ana-${admin.osmId}@example.org`,
        roles: ["asistente"],
      });
      const second = await participants.create(eventId, {
        fullName: "Bea López",
        email: `bea-${admin.osmId}@example.org`,
        roles: ["voluntario"],
      });
      await assert.rejects(
        () =>
          participants.update(
            eventId,
            second.id,
            { fullName: "Bea López", email: first.email ?? "" },
            { adminUserId: admin.id, ipAddress: null },
          ),
        (error: unknown) => {
          assert.ok(error instanceof BadRequestException);
          const body = error.getResponse() as { details?: { field: string; message: string }[] };
          assert.equal(body.details?.[0]?.field, "email");
          assert.match(body.details?.[0]?.message ?? "", /ya está en este evento/);
          return true;
        },
      );
      await assert.rejects(
        () =>
          participants.update(
            eventId,
            second.id,
            {
              fullName: "Bea López",
              email: second.email ?? "",
              countryCode: "CO",
              docTypeCode: "CC",
              docNumber: "12",
            },
            { adminUserId: admin.id, ipAddress: null },
          ),
        (error: unknown) => {
          assert.ok(error instanceof BadRequestException);
          const body = error.getResponse() as { details?: { field: string; message: string }[] };
          assert.equal(body.details?.[0]?.field, "docNumber");
          return true;
        },
      );
      const unchanged = await prisma.participant.findUniqueOrThrow({ where: { id: second.id } });
      assert.equal(unchanged.email, second.email);
      assert.equal(unchanged.fullName, "Bea López");
    } finally {
      await removeEvent(prisma, eventId);
    }
  });

  it("allows the event editor and refuses another editor", async () => {
    const owner = await adminUser(prisma, adminIds, "edit-owner", "editor");
    const other = await adminUser(prisma, adminIds, "edit-other", "editor");
    const admin = await adminUser(prisma, adminIds, "edit-staff", "admin");
    const eventId = await readyEvent(events, prisma, owner.id, eventIds);
    try {
      const person = await participants.create(eventId, {
        fullName: "Ana Quetama",
        email: `ana-${owner.osmId}@example.org`,
        roles: ["asistente"],
      });
      const body = { fullName: "Ana Quetamá", email: `ana-${owner.osmId}@example.org` };
      await assert.rejects(
        () => participants.update(eventId, person.id, body, { adminUserId: other.id, ipAddress: null }),
        ForbiddenException,
      );
      const byOwner = await participants.update(eventId, person.id, body, { adminUserId: owner.id, ipAddress: null });
      assert.equal(byOwner.fullName, "Ana Quetamá");
      const byAdmin = await participants.update(
        eventId,
        person.id,
        { fullName: "Ana Quetama López", email: body.email },
        { adminUserId: admin.id, ipAddress: null },
      );
      assert.equal(byAdmin.fullName, "Ana Quetama López");
    } finally {
      await removeEvent(prisma, eventId);
    }
  });

  it("reissues an issued certificate with the corrected data", async () => {
    const admin = await adminUser(prisma, adminIds, "edit-reissue");
    const eventId = await readyEvent(events, prisma, admin.id, eventIds);
    try {
      const email = `ana-${admin.osmId}@example.org`;
      const person = await participants.create(eventId, {
        fullName: "Ana Quetama",
        email,
        roles: ["asistente"],
        activityTitle: "Mapatón",
      });
      const original = person.certificates[0];
      assert.ok(original);
      await prisma.certificate.update({ where: { id: original.id }, data: { status: "issued", issuedAt: new Date() } });
      await participants.update(
        eventId,
        person.id,
        { fullName: "Ana Quetamá", email, activityTitle: "Mapatón" },
        { adminUserId: admin.id, ipAddress: "127.0.0.1" },
      );
      const reissued = await participants.reissue(eventId, person.id, { adminUserId: admin.id, ipAddress: "127.0.0.1" });
      assert.equal(reissued.reissued, 1);
      const revoked = await prisma.certificate.findUniqueOrThrow({ where: { id: original.id }, include: { replacedBy: true, badgeAssertion: true } });
      assert.equal(revoked.status, "revoked");
      assert.equal(revoked.revokeReason, "Corrección de datos");
      assert.equal(revoked.badgeAssertion?.status, "revoked");
      const replacement = revoked.replacedBy;
      assert.ok(replacement);
      assert.equal(replacement.status, "pending");
      assert.equal(replacement.roleCode, original.roleCode);
      assert.equal(replacement.templateId, original.templateId);
      assert.equal(replacement.mode, original.mode);
      assert.notEqual(replacement.id, original.id);
      const badge = await prisma.badgeAssertion.findUniqueOrThrow({ where: { certificateId: replacement.id } });
      assert.equal(badge.status, "pending");
      assert.equal(badge.issuedAt, null);
      assert.equal(badge.recipientName, "Ana Quetamá");
      const page = await issue.metadata(original.slug, "Mozilla/5.0", undefined);
      assert.equal(page.status, "revoked");
      assert.equal(page.fullName, null);
      assert.equal(page.replacedBySlug, replacement.slug);
      assert.match(page.replacedByPermalink ?? "", new RegExp(`/c/${replacement.slug}$`));
      assert.equal(JSON.stringify(page).includes("Corrección de datos"), false);
      const found = await search.search({ kind: "email", email });
      const revokedItem = found.items.find((item) => item.slug === original.slug);
      const replacementItem = found.items.find((item) => item.slug === replacement.slug);
      assert.equal(revokedItem?.status, "revoked");
      assert.equal(revokedItem?.fullName, null);
      assert.equal(revokedItem?.replacedBySlug, replacement.slug);
      assert.equal(replacementItem?.status, "pending");
    } finally {
      await removeEvent(prisma, eventId);
    }
  });
});

async function adminUser(prisma: PrismaService, ids: string[], name: string, role: "admin" | "editor" = "admin") {
  const user = await prisma.adminUser.create({
    data: { osmId: BigInt(Date.now()) * 1000n + BigInt(ids.length + Math.floor(Math.random() * 100)), osmUsername: `${name}-${Date.now()}`, role },
  });
  ids.push(user.id);
  return user;
}

async function readyEvent(events: EventsService, prisma: PrismaService, adminId: string, eventIds: string[]) {
  const event = await events.create(adminId, {
    name: "Mapatón de prueba",
    year: 2026,
    startDate: "2026-11-22",
    countryCode: "CO",
    allowedRoles: ["asistente", "voluntario"],
  });
  eventIds.push(event.id);
  const template = await prisma.certificateTemplate.create({
    data: { eventId: event.id, roleCode: null, name: "General", layout: { layers: [] } },
  });
  await prisma.event.update({ where: { id: event.id }, data: { defaultTemplateId: template.id } });
  await events.update(adminId, event.id, { status: "active" }, null);
  return event.id;
}

async function removeEvent(prisma: PrismaService, eventId: string) {
  await prisma.permalinkAccessLog.deleteMany({ where: { certificate: { eventId } } });
  await prisma.certificate.updateMany({ where: { eventId }, data: { replacedById: null } });
  const certificates = await prisma.certificate.findMany({ where: { eventId }, select: { id: true, storedFileId: true } });
  const people = await prisma.participant.findMany({ where: { eventId }, select: { id: true } });
  const entityIds = [eventId, ...people.map((person) => person.id), ...certificates.map((certificate) => certificate.id)];
  await prisma.auditLog.deleteMany({ where: { entityId: { in: entityIds } } });
  await prisma.certificate.deleteMany({ where: { eventId } });
  const fileIds = certificates.flatMap((certificate) => (certificate.storedFileId ? [certificate.storedFileId] : []));
  if (fileIds.length > 0) {
    await prisma.storedFile.deleteMany({ where: { id: { in: fileIds } } });
  }
  await prisma.participant.deleteMany({ where: { eventId } });
  await prisma.badgeClass.deleteMany({ where: { eventId } });
  await prisma.venue.deleteMany({ where: { eventId } });
  await prisma.event.update({ where: { id: eventId }, data: { defaultTemplateId: null } }).catch(() => undefined);
  await prisma.certificateTemplate.deleteMany({ where: { eventId } });
  await prisma.event.delete({ where: { id: eventId } }).catch(() => undefined);
}
