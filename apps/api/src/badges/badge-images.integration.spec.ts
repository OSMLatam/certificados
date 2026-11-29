import "reflect-metadata";
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { config as loadDotenv } from "dotenv";
import { BadRequestException } from "@nestjs/common";
import { loadEnv } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { EventAccess } from "../events/event-access";
import { EventsService } from "../events/events.service";
import { classJson, issuerJson } from "./badge-documents";
import { BadgeImageService } from "./badge-images.service";

loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
const env = loadEnv();

const png1x1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("badge image storage", () => {
  const prisma = new PrismaService();
  const storage = new StorageService(env);
  const images = new BadgeImageService(env, prisma, storage);
  const events = new EventsService(prisma, new EventAccess(prisma));

  it("uses the class image, then the event, then the instance, and drops the cached assertion", async () => {
    const stamp = Date.now();
    let eventId = "";
    let adminId = "";
    let previousIssuerKey: string | null = null;
    let previousIssuerBytes: Buffer | null = null;
    try {
      await storage.ping();
      const admin = await prisma.adminUser.create({
        data: { osmId: BigInt(stamp), osmUsername: `badge-img-${stamp}`, role: "admin" },
      });
      adminId = admin.id;
      const event = await events.create(admin.id, {
        name: `Insignia ${stamp}`,
        year: 2026,
        startDate: "2026-11-22",
        countryCode: "CO",
        allowedRoles: ["asistente", "voluntario"],
      });
      eventId = event.id;
      const classes = await prisma.badgeClass.findMany({ where: { eventId }, orderBy: { roleCode: "asc" } });
      const assistant = classes.find((item) => item.roleCode === "asistente");
      const volunteer = classes.find((item) => item.roleCode === "voluntario");
      assert.ok(assistant && volunteer);
      const issuerBefore = await prisma.badgeIssuer.findFirst();
      previousIssuerKey = issuerBefore?.imageStorageKey ?? null;
      if (previousIssuerKey) {
        previousIssuerBytes = await storage.get(previousIssuerKey);
      }

      const fallback = env.SITE_LOGO_URL.trim() || `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/badges/default.svg`;
      const before = await classJson(prisma, env.PUBLIC_BASE_URL, assistant.id, env.SITE_LOGO_URL);
      assert.equal(before?.image, fallback);

      const script = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`);
      await assert.rejects(() => images.set("event", eventId, script, admin.id, null), (error: unknown) => {
        assert.ok(error instanceof BadRequestException);
        const body = error.getResponse() as { details?: { message?: string }[] };
        assert.match(body.details?.[0]?.message ?? "", /El SVG tiene elementos no permitidos/);
        return true;
      });
      const wide = squarePng(256);
      wide.writeUInt32BE(400, 20);
      await assert.rejects(() => images.set("event", eventId, wide, admin.id, null), (error: unknown) => {
        assert.ok(error instanceof BadRequestException);
        return true;
      });

      await images.set("instance", null, squarePng(256), admin.id, "127.0.0.1");
      const withInstance = await classJson(prisma, env.PUBLIC_BASE_URL, assistant.id, env.SITE_LOGO_URL);
      assert.match(String(withInstance?.image), /\/badges\/images\/[a-f0-9]{64}\.png$/);
      const issuer = await issuerJson(prisma, env.PUBLIC_BASE_URL, env.SITE_NAME, env.PRIVACY_CONTACT_EMAIL, env.SITE_LOGO_URL);
      assert.equal(issuer.image, withInstance?.image);

      await prisma.badgeAssertion.create({
        data: {
          slug: `a${String(stamp).slice(-11)}`,
          badgeClassId: assistant.id,
          recipientName: "Ada",
          recipientSalt: "salt",
          assertionJson: { cached: true },
        },
      });
      await prisma.badgeAssertion.create({
        data: {
          slug: `v${String(stamp).slice(-11)}`,
          badgeClassId: volunteer.id,
          recipientName: "Ada",
          recipientSalt: "salt",
          assertionJson: { cached: true },
        },
      });

      const eventImage = await images.set("event", eventId, cleanSvg(), admin.id, null);
      assert.equal(eventImage.source, "event");
      assert.match(eventImage.imageUrl, /\.svg$/);
      const svgName = eventImage.imageUrl.split("/").pop() ?? "";
      const served = await images.readPublic(svgName);
      assert.equal(served?.headers["Content-Type"], "image/svg+xml; charset=utf-8");
      assert.equal(served?.headers["Content-Security-Policy"], "default-src 'none'; style-src 'unsafe-inline'");
      assert.equal(served?.headers["X-Content-Type-Options"], "nosniff");
      const afterEvent = await classJson(prisma, env.PUBLIC_BASE_URL, volunteer.id, env.SITE_LOGO_URL);
      assert.equal(afterEvent?.image, eventImage.imageUrl);
      const cached = await prisma.badgeAssertion.findFirst({ where: { badgeClassId: volunteer.id } });
      assert.equal(cached?.assertionJson, null);

      const classImage = await images.set("class", assistant.id, squarePng(512), admin.id, null);
      assert.equal(classImage.source, "class");
      const assistantJson = await classJson(prisma, env.PUBLIC_BASE_URL, assistant.id, env.SITE_LOGO_URL);
      const volunteerJson = await classJson(prisma, env.PUBLIC_BASE_URL, volunteer.id, env.SITE_LOGO_URL);
      assert.equal(assistantJson?.image, classImage.imageUrl);
      assert.equal(volunteerJson?.image, eventImage.imageUrl);
      const pngName = classImage.imageUrl.split("/").pop() ?? "";
      const png = await images.readPublic(pngName);
      assert.equal(png?.headers["Content-Type"], "image/png");
      assert.equal(png?.body.subarray(0, 4).toString("hex"), "89504e47");

      const audits = await prisma.auditLog.findMany({
        where: { adminUserId: admin.id, action: { in: ["badge_image_set", "badge_image_clear"] } },
        orderBy: { createdAt: "asc" },
      });
      assert.deepEqual(
        audits.map((entry) => (entry.metadata as { scope?: string }).scope),
        ["instancia", "evento", "clase"],
      );
    } finally {
      const issuer = await prisma.badgeIssuer.findFirst();
      if (issuer) {
        if (previousIssuerKey && previousIssuerBytes) {
          const mime = previousIssuerKey.endsWith(".svg") ? "image/svg+xml" : "image/png";
          await storage.put(previousIssuerKey, previousIssuerBytes, mime);
        }
        await prisma.badgeIssuer.update({ where: { id: issuer.id }, data: { imageStorageKey: previousIssuerKey } });
      }
      if (eventId) {
        await prisma.badgeAssertion.deleteMany({ where: { badgeClass: { eventId } } });
        await prisma.event.update({ where: { id: eventId }, data: { badgeImageStorageKey: null } });
        await prisma.badgeClass.updateMany({ where: { eventId }, data: { imageStorageKey: null } });
        await prisma.badgeClass.deleteMany({ where: { eventId } });
        await prisma.event.delete({ where: { id: eventId } });
      }
      if (adminId) {
        await prisma.auditLog.deleteMany({ where: { adminUserId: adminId } });
        await prisma.adminUser.delete({ where: { id: adminId } });
      }
    }
  });
});

function squarePng(side: number): Buffer {
  const copy = Buffer.from(png1x1);
  copy.writeUInt32BE(side, 16);
  copy.writeUInt32BE(side, 20);
  return copy;
}

function cleanSvg(): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><circle cx="10" cy="10" r="4" fill="#0b3d0b"/></svg>`,
  );
}
