import "reflect-metadata";
import path from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { config as loadDotenv } from "dotenv";
import { loadEnv, type AppEnv } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { EventAccess } from "../events/event-access";
import { EventsService } from "../events/events.service";
import { ParticipantsService } from "./participants.service";
import { ParticipantSearchService } from "./participant-search.service";

loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
const env = loadEnv();

describe("participant search", () => {
  const prisma = new PrismaService();
  const access = new EventAccess(prisma);
  const events = new EventsService(prisma, access);
  const participants = new ParticipantsService(env, prisma, access);
  const search = new ParticipantSearchService(env, prisma);
  const ac3 = new ParticipantSearchService({ ...env, INSTANCE: "ac3" } as AppEnv, prisma);

  it("finds a person by part of the name, the document, or the certificate address", async () => {
    const stamp = Date.now();
    const digits = String(stamp).slice(-10);
    const dotted = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    const email = `andres.${stamp}@example.org`;
    let adminId = "";
    let editorId = "";
    const eventIds: string[] = [];
    try {
      const admin = await prisma.adminUser.create({
        data: { osmId: BigInt(stamp), osmUsername: `busca-${stamp}`, role: "admin" },
      });
      const editor = await prisma.adminUser.create({
        data: { osmId: BigInt(stamp + 1), osmUsername: `editor-${stamp}`, role: "editor" },
      });
      adminId = admin.id;
      editorId = editor.id;
      const event = await events.create(admin.id, {
        name: `Búsqueda ${stamp}`,
        year: 2026,
        startDate: "2026-11-22",
        countryCode: "CO",
        allowedRoles: ["asistente", "voluntario"],
      });
      eventIds.push(event.id);
      const venue = await events.createVenue(event.id, { name: "Bogotá", code: "BOG" });
      const template = await prisma.certificateTemplate.create({
        data: { eventId: event.id, roleCode: null, name: "General", layout: { layers: [] } },
      });
      await prisma.event.update({ where: { id: event.id }, data: { defaultTemplateId: template.id } });

      const andres = await participants.create(event.id, {
        fullName: "Andrés Gómez",
        email,
        roles: ["asistente", "voluntario"],
        venueCode: venue.code,
        countryCode: "CO",
        docTypeCode: "CC",
        docNumber: digits,
        activityTitle: "Mapatón de prueba",
      });
      await participants.create(event.id, {
        fullName: "GÓMEZ",
        email: `gomez.${stamp}@example.org`,
        roles: ["voluntario"],
      });
      const erased = await participants.create(event.id, {
        fullName: "Borrado Gómez",
        email: `borrado.${stamp}@example.org`,
        roles: ["asistente"],
      });
      await prisma.participant.update({ where: { id: erased.id }, data: { erasedAt: new Date() } });

      const withdrawn = await events.create(admin.id, {
        name: `Retirado ${stamp}`,
        year: 2026,
        startDate: "2026-11-01",
        countryCode: "CO",
        allowedRoles: ["asistente"],
      });
      eventIds.push(withdrawn.id);
      const withdrawnTemplate = await prisma.certificateTemplate.create({
        data: { eventId: withdrawn.id, roleCode: null, name: "General", layout: { layers: [] } },
      });
      await prisma.event.update({ where: { id: withdrawn.id }, data: { defaultTemplateId: withdrawnTemplate.id } });
      await participants.create(withdrawn.id, {
        fullName: "Quiteria Gómez",
        email: `quiteria.${stamp}@example.org`,
        roles: ["asistente"],
      });
      await prisma.event.update({ where: { id: withdrawn.id }, data: { deletedAt: new Date() } });

      const inEvent = { eventId: event.id, page: 1, pageSize: 20 } as const;
      const byName = await search.search({ id: admin.id, role: "admin" }, { q: "gomez", ...inEvent }, "127.0.0.1");
      assert.deepEqual(byName.items.map((item) => item.fullName).sort(), ["Andrés Gómez", "GÓMEZ"]);
      const withdrawnHidden = await search.search({ id: admin.id, role: "admin" }, { q: "quiteria gomez", page: 1, pageSize: 20 }, null);
      assert.equal(withdrawnHidden.items.some((item) => item.event.id === withdrawn.id), false);
      const withdrawnHit = await search.search(
        { id: admin.id, role: "admin" },
        { q: "quiteria gomez", includeWithdrawn: true, page: 1, pageSize: 20 },
        null,
      );
      const withdrawnPerson = withdrawnHit.items.find((item) => item.event.id === withdrawn.id);
      assert.equal(withdrawnPerson?.fullName, "Quiteria Gómez");
      assert.equal(withdrawnPerson?.event.withdrawn, true);
      assert.equal(withdrawnPerson?.certificates.length, 1);
      const eitherOrder = await Promise.all([
        search.search({ id: admin.id, role: "admin" }, { q: "andres gomez", ...inEvent }, null),
        search.search({ id: admin.id, role: "admin" }, { q: "gomez andres", ...inEvent }, null),
      ]);
      for (const page of eitherOrder) {
        assert.deepEqual(page.items.map((item) => item.fullName), ["Andrés Gómez"]);
        assert.equal(page.items[0]?.certificates.length, 2);
        assert.equal(page.items[0]?.event.withdrawn, false);
      }

      const byDocument = await search.search({ id: admin.id, role: "admin" }, { q: dotted, ...inEvent }, null);
      assert.equal(byDocument.items.length, 1);
      assert.equal(byDocument.items[0]?.document?.docNumber, digits);
      assert.equal(byDocument.items[0]?.email, email);
      assert.equal(byDocument.items[0]?.venue?.name, "Bogotá");
      assert.equal(byDocument.items[0]?.certificates[0]?.activityTitle, "Mapatón de prueba");

      const slug = andres.certificates[0]?.slug ?? "";
      const badgeSlug = andres.certificates[0]?.badgeSlug ?? "";
      const byUrl = await search.search(
        { id: admin.id, role: "admin" },
        { q: `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/c/${slug}`, page: 1, pageSize: 20 },
        null,
      );
      assert.equal(byUrl.items[0]?.certificates.some((certificate) => certificate.slug === slug), true);
      const byBadge = await search.search(
        { id: admin.id, role: "admin" },
        { q: `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/b/${badgeSlug}`, page: 1, pageSize: 20 },
        null,
      );
      assert.equal(byBadge.items[0]?.id, andres.id);

      const hidden = await search.search({ id: admin.id, role: "admin" }, { q: "borrado gomez", ...inEvent }, null);
      assert.equal(hidden.meta.total, 0);

      const asEditor = await search.search({ id: editor.id, role: "editor" }, { q: "andres gomez", ...inEvent }, null);
      assert.equal(asEditor.items[0]?.email, `an***@${email.split("@")[1]}`);
      assert.equal(asEditor.items[0]?.document?.docNumber.includes(digits), false);
      assert.match(asEditor.items[0]?.document?.docNumber ?? "", /^\*+\d{4}$/);
      assert.equal(JSON.stringify(asEditor.items).includes(email), false);

      const noise = await search.search({ id: admin.id, role: "admin" }, { q: "%_' ", page: 1, pageSize: 20 }, null);
      assert.equal(noise.meta.total, 0);
      const quote = await search.search({ id: admin.id, role: "admin" }, { q: "' OR 1=1 --", page: 1, pageSize: 20 }, null);
      assert.equal(quote.meta.total, 0);

      let folio = 424242;
      while (
        String(stamp).includes(String(folio)) ||
        email.includes(String(folio)) ||
        digits.startsWith(String(folio)) ||
        (await prisma.certificate.findFirst({ where: { folio } }))
      ) {
        folio += 1;
      }
      await prisma.certificate.update({ where: { slug }, data: { folio } });
      const onOsm = await search.search({ id: admin.id, role: "admin" }, { q: String(folio), page: 1, pageSize: 20 }, null);
      assert.equal(onOsm.items.some((item) => item.id === andres.id), false);
      const onAc3 = await ac3.search({ id: admin.id, role: "admin" }, { q: String(folio), page: 1, pageSize: 20 }, null);
      assert.equal(onAc3.items.some((item) => item.certificates.some((certificate) => certificate.folio === folio)), true);

      const audits = await prisma.auditLog.findMany({
        where: { adminUserId: admin.id, action: "participant_search" },
        orderBy: { createdAt: "asc" },
      });
      assert.equal(audits.length > 0, true);
      const first = audits[0]?.metadata as { q?: string; resultCount?: number; eventId?: string; includeWithdrawn?: boolean; items?: unknown };
      assert.equal(first.q, "gomez");
      assert.equal(first.eventId, event.id);
      assert.equal(first.includeWithdrawn, false);
      assert.equal(first.resultCount, 2);
      assert.equal(first.items, undefined);
      assert.equal(JSON.stringify(first).includes(email), false);
      const shownAudit = audits.find((entry) => {
        const meta = entry.metadata as { q?: string; includeWithdrawn?: boolean };
        return meta.q === "quiteria gomez" && meta.includeWithdrawn === true;
      });
      assert.ok(shownAudit);
    } finally {
      if (eventIds.length > 0) {
        await prisma.event.updateMany({ where: { id: { in: eventIds } }, data: { defaultTemplateId: null, deletedAt: null } });
        await prisma.badgeAssertion.deleteMany({ where: { certificate: { eventId: { in: eventIds } } } });
        await prisma.certificate.deleteMany({ where: { eventId: { in: eventIds } } });
        await prisma.participant.deleteMany({ where: { eventId: { in: eventIds } } });
        await prisma.certificateTemplate.deleteMany({ where: { eventId: { in: eventIds } } });
        await prisma.venue.deleteMany({ where: { eventId: { in: eventIds } } });
        await prisma.badgeClass.deleteMany({ where: { eventId: { in: eventIds } } });
        await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
      }
      const actors = [adminId, editorId].filter(Boolean);
      if (actors.length > 0) {
        await prisma.auditLog.deleteMany({ where: { adminUserId: { in: actors } } });
        await prisma.adminUser.deleteMany({ where: { id: { in: actors } } });
      }
    }
  });
});
