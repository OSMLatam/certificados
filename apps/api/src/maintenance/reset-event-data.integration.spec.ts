import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { config as loadDotenv } from "dotenv";
import { loadEnv } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { parseResetArgs, runReset } from "./reset-event-data";

loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
const env = loadEnv();

describe("reset event data", () => {
  it("reads the confirm flag only when the text is exact", () => {
    assert.equal(parseResetArgs(["--instance=osm_lat"]).confirm, false);
    assert.equal(parseResetArgs(["--confirm=BORRAR"]).confirm, false);
    assert.equal(parseResetArgs(["--instance=osm_lat", "--confirm=BORRAR-DATOS-DE-EVENTOS"]).confirm, true);
  });

  it("leaves the database alone until the instance and the confirm flag match", async () => {
    const database = new URL(env.DATABASE_URL);
    assert.ok(database.hostname === "localhost" || database.hostname === "127.0.0.1");
    const stamp = Date.now();
    const started = new Date();
    const prisma = new PrismaService();
    const storage = new StorageService(env);
    const backupDir = await mkdtemp(path.join(tmpdir(), "reset-event-data-"));
    const keptObject = `unrelated/reset-${stamp}.txt`;
    const certificateObject = `certs/reset-${stamp}.pdf`;
    const failingObject = `certs/reset-${stamp}-fail.pdf`;
    let adminId = "";
    let eventId = "";
    let keptClassId = "";
    const rolesBefore = await prisma.role.count();
    const legalBefore = await prisma.instanceLegal.findFirst({ select: { lastFolio: true } });
    try {
      await storage.ping();
      await storage.put(keptObject, Buffer.from("conservar"), "text/plain");
      await storage.put(certificateObject, Buffer.from("%PDF-1.4"), "application/pdf");
      await storage.put(failingObject, Buffer.from("%PDF-1.4"), "application/pdf");
      const admin = await prisma.adminUser.create({
        data: { osmId: BigInt(stamp), osmUsername: `reset-${stamp}`, role: "editor", isActive: true },
      });
      adminId = admin.id;
      await prisma.adminSession.create({
        data: { id: `s${String(stamp).slice(-20)}`, adminUserId: admin.id, expiresAt: new Date(Date.now() + 3_600_000) },
      });
      const event = await prisma.event.create({
        data: {
          name: `Reset ${stamp}`,
          year: 2026,
          startDate: new Date("2026-11-22"),
          countryCode: "CO",
          allowedRoles: ["asistente"],
          createdById: admin.id,
          badgeImageStorageKey: `badge-images/${"a".repeat(64)}.png`,
        },
      });
      eventId = event.id;
      const venue = await prisma.venue.create({ data: { eventId, name: "Bogotá", code: "bog" } });
      const person = await prisma.participant.create({ data: { eventId, venueId: venue.id, fullName: "Ada Reset" } });
      const file = await prisma.storedFile.create({
        data: { storageKey: certificateObject, mimeType: "application/pdf", byteSize: 8, checksumSha256: "b".repeat(64), uploadedById: admin.id },
      });
      await prisma.storedFile.create({
        data: { storageKey: failingObject, mimeType: "application/pdf", byteSize: 8, checksumSha256: "c".repeat(64), uploadedById: admin.id },
      });
      const template = await prisma.certificateTemplate.create({
        data: { eventId, name: "General", layout: { layers: [] }, backgroundFileId: file.id },
      });
      await prisma.event.update({ where: { id: eventId }, data: { defaultTemplateId: template.id } });
      const certificate = await prisma.certificate.create({
        data: { slug: `r${String(stamp).slice(-11)}`, participantId: person.id, eventId, venueId: venue.id, roleCode: "asistente", mode: "generated", templateId: template.id, storedFileId: file.id },
      });
      const badgeClass = await prisma.badgeClass.create({
        data: {
          code: `event-${stamp}`,
          type: "event_role",
          name: "Asistente",
          description: "prueba",
          criteriaNarrative: "prueba",
          externalSource: "certificate_sync",
          eventId,
          roleCode: "asistente",
        },
      });
      await prisma.badgeAssertion.create({
        data: { slug: `b${String(stamp).slice(-11)}`, badgeClassId: badgeClass.id, certificateId: certificate.id, recipientName: "Ada", recipientSalt: "salt" },
      });
      const keptClass = await prisma.badgeClass.create({
        data: {
          code: `osm-keep-${stamp}`,
          type: "osm_activity",
          name: "Mantener",
          description: "no borrar",
          criteriaNarrative: "prueba",
          externalSource: "manual_import",
        },
      });
      keptClassId = keptClass.id;
      await prisma.auditLog.create({
        data: { adminUserId: admin.id, action: "event_status_change", entityType: "event", entityId: eventId, metadata: {} },
      });

      const base = { envInstance: env.INSTANCE, backupDir, databaseUrl: env.DATABASE_URL, prisma, deps: { dump: failingDump, deleteObject: (key: string) => storage.delete(key) } };
      const rehearsal = await runReset({ ...base, requestedInstance: env.INSTANCE, confirm: false });
      assert.equal(rehearsal.mode, "dry-run");
      assert.equal(await prisma.event.count({ where: { id: eventId } }), 1);

      const mismatch = await runReset({ ...base, requestedInstance: env.INSTANCE === "osm_lat" ? "ac3" : "osm_lat", confirm: true });
      assert.equal(mismatch.mode, "refused");
      assert.equal(await prisma.event.count({ where: { id: eventId } }), 1);
      assert.equal(await prisma.adminUser.findUnique({ where: { id: adminId } }).then((row) => row?.role), "editor");

      await assert.rejects(() => runReset({ ...base, requestedInstance: env.INSTANCE, confirm: true }));
      assert.equal(await prisma.event.count({ where: { id: eventId } }), 1);

      const done = await runReset({
        ...base,
        requestedInstance: env.INSTANCE,
        confirm: true,
        deps: {
          dump: async (_url, file) => {
            await writeFile(file, "dump");
          },
          deleteObject: async (key) => {
            if (key === failingObject) {
              throw new Error("minio");
            }
            await storage.delete(key);
          },
        },
      });
      assert.equal(done.mode, "deleted");
      assert.equal(await prisma.event.count(), 0);
      assert.equal(await prisma.certificate.count(), 0);
      assert.equal(await prisma.role.count(), rolesBefore);
      const keptAdmin = await prisma.adminUser.findUnique({ where: { id: adminId } });
      assert.equal(keptAdmin?.role, "editor");
      assert.equal(keptAdmin?.isActive, true);
      assert.equal(await prisma.adminSession.count({ where: { adminUserId: adminId } }), 1);
      assert.equal(await prisma.badgeClass.count({ where: { id: keptClassId } }), 1);
      assert.equal(await prisma.auditLog.count(), 1);
      const audit = await prisma.auditLog.findFirstOrThrow();
      assert.equal(audit.action, "data_reset");
      assert.equal((audit.metadata as { events?: number }).events !== undefined, true);
      assert.equal(await prisma.instanceLegal.findFirst({ select: { lastFolio: true } }).then((row) => row?.lastFolio), legalBefore?.lastFolio);
      assert.equal(await readFile(done.dumpFile ?? "", "utf8"), "dump");
      assert.match(await readFile(done.keyFile ?? "", "utf8"), new RegExp(certificateObject.replace(/[.]/g, "\\.")));
      await assert.rejects(() => storage.get(certificateObject));
      assert.equal((await storage.get(keptObject)).toString(), "conservar");
      assert.equal(done.failedObjects.includes(failingObject), true);

      if (legalBefore) {
        await runReset({
          envInstance: "ac3",
          requestedInstance: "ac3",
          confirm: true,
          backupDir,
          databaseUrl: env.DATABASE_URL,
          prisma,
          deps: {
            dump: async (_url, file) => {
              await writeFile(file, "dump");
            },
            deleteObject: async () => undefined,
          },
        });
        assert.equal((await prisma.instanceLegal.findFirst({ select: { lastFolio: true } }))?.lastFolio, 0);
      }
    } finally {
      await storage.delete(keptObject).catch(() => undefined);
      await storage.delete(certificateObject).catch(() => undefined);
      await storage.delete(failingObject).catch(() => undefined);
      if (eventId) {
        await prisma.badgeAssertion.deleteMany({ where: { badgeClass: { eventId } } });
        await prisma.permalinkAccessLog.deleteMany({ where: { certificate: { eventId } } });
        await prisma.certificate.deleteMany({ where: { eventId } });
        await prisma.participant.deleteMany({ where: { eventId } });
        await prisma.venue.deleteMany({ where: { eventId } });
        await prisma.event.updateMany({ where: { id: eventId }, data: { defaultTemplateId: null } });
        await prisma.certificateTemplate.deleteMany({ where: { eventId } });
        await prisma.badgeClass.deleteMany({ where: { eventId } });
        await prisma.event.deleteMany({ where: { id: eventId } });
      }
      if (keptClassId) {
        await prisma.badgeAssertion.deleteMany({ where: { badgeClassId: keptClassId } });
        await prisma.badgeClass.deleteMany({ where: { id: keptClassId } });
      }
      await prisma.storedFile.deleteMany({ where: { storageKey: { in: [certificateObject, failingObject] } } });
      if (adminId) {
        await prisma.auditLog.deleteMany({ where: { adminUserId: adminId } });
      }
      await prisma.auditLog.deleteMany({ where: { action: "data_reset", createdAt: { gte: started } } });
      if (legalBefore) {
        await prisma.instanceLegal.updateMany({ data: { lastFolio: legalBefore.lastFolio } });
      }
      if (adminId) {
        await prisma.adminSession.deleteMany({ where: { adminUserId: adminId } });
        await prisma.adminUser.deleteMany({ where: { id: adminId } });
      }
      await prisma.$disconnect();
      await rm(backupDir, { recursive: true, force: true });
    }
  });
});

async function failingDump(): Promise<void> {
  throw new Error("el respaldo falló");
}
