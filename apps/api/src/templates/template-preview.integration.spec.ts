import "reflect-metadata";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { config as loadDotenv } from "dotenv";
import { minimalCertificateLayout } from "@certificados/shared";
import { loadEnv } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { EventAccess } from "../events/event-access";
import { EventsService } from "../events/events.service";
import { PdfService } from "../pdf/pdf.service";
import { TemplatesService } from "./templates.service";

loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
const env = loadEnv();

describe("template preview", () => {
  const prisma = new PrismaService();
  const storage = new StorageService(env);
  const pdf = new PdfService(env);
  const templates = new TemplatesService(env, prisma, new EventAccess(prisma), storage, pdf);
  const events = new EventsService(prisma, new EventAccess(prisma));

  it("renders a sample PDF from the current layout", { timeout: 90_000 }, async () => {
    let adminId = "";
    let eventId = "";
    try {
      const admin = await prisma.adminUser.create({
        data: { osmId: BigInt(Date.now()), osmUsername: `preview-${Date.now()}`, role: "admin" },
      });
      adminId = admin.id;
      const event = await events.create(admin.id, {
        name: "Evento de ejemplo",
        year: 2026,
        startDate: "2026-11-22",
        countryCode: "CO",
        allowedRoles: ["asistente"],
      });
      eventId = event.id;
      const created = await templates.create(event.id, { name: "General" });
      const bytes = await templates.previewPdf(event.id, created.id, minimalCertificateLayout());
      assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
      const dir = mkdtempSync(path.join(tmpdir(), "preview-"));
      const file = path.join(dir, "vista.pdf");
      writeFileSync(file, bytes);
      const text = execFileSync("pdftotext", [file, "-"], { encoding: "utf8" });
      assert.match(text, /Nombre del participante/);
      assert.match(text, /Evento de ejemplo/);
      assert.match(text, /Asistente/);
    } finally {
      await pdf.onModuleDestroy().catch(() => undefined);
      if (eventId) {
        await prisma.event.update({ where: { id: eventId }, data: { defaultTemplateId: null } }).catch(() => undefined);
        await prisma.certificateTemplate.deleteMany({ where: { eventId } });
        await prisma.auditLog.deleteMany({ where: { entityId: eventId } });
        await prisma.event.delete({ where: { id: eventId } }).catch(() => undefined);
      }
      if (adminId) {
        await prisma.adminUser.delete({ where: { id: adminId } }).catch(() => undefined);
      }
      await prisma.$disconnect();
    }
  });
});
