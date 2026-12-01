import "reflect-metadata";
import path from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { config as loadDotenv } from "dotenv";
import { BadRequestException } from "@nestjs/common";
import { loadEnv } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { EventAccess } from "../events/event-access";
import { EventsService } from "../events/events.service";
import { ParticipantsService } from "../participants/participants.service";
import { SearchService } from "./search.service";
import { EraseService } from "../participants/erase.service";
import { StorageService } from "../storage/storage.service";

loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
const env = loadEnv();

describe("public search", () => {
  const prisma = new PrismaService();
  const access = new EventAccess(prisma);
  const events = new EventsService(prisma, access);
  const participants = new ParticipantsService(env, prisma, access);
  const search = new SearchService(env, prisma);

  it("returns every active certificate for an email or a normalized document", async () => {
    const eventIds: string[] = [];
    let adminId = "";
    let profileId = "";
    let classId = "";
    try {
      const admin = await prisma.adminUser.create({
        data: { osmId: BigInt(Date.now()), osmUsername: "search-spec", role: "admin" },
      });
      adminId = admin.id;
      const active = await readyEvent(events, prisma, admin.id, "Mapatón activo", "active");
      const older = await readyEvent(events, prisma, admin.id, "FLISoL anterior", "active");
      const draft = await readyEvent(events, prisma, admin.id, "Borrador", "draft");
      eventIds.push(active.id, older.id, draft.id);
      await prisma.event.update({ where: { id: older.id }, data: { startDate: new Date("2024-08-01T00:00:00.000Z"), year: 2024 } });

      await participants.create(active.id, {
        fullName: "Ada Lovelace",
        email: "Ada@Example.ORG",
        roles: ["asistente", "voluntario"],
        countryCode: "CO",
        docTypeCode: "CC",
        docNumber: "1234567890",
      });
      await participants.create(older.id, {
        fullName: "Ada Lovelace",
        email: "ada@example.org",
        roles: ["ponente"],
        countryCode: "CO",
        docTypeCode: "CC",
        docNumber: "12.345.678-90",
      });
      await participants.create(draft.id, {
        fullName: "Ada Lovelace",
        email: "ada@example.org",
        roles: ["asistente"],
        countryCode: "CO",
        docTypeCode: "CC",
        docNumber: "1234567890",
      });

      const byEmail = await search.search({ kind: "email", email: "ADA@example.org" });
      assert.equal(byEmail.message, null);
      assert.deepEqual(
        byEmail.items.map((item) => `${item.eventName}:${item.roleCode}`).sort(),
        ["FLISoL anterior:ponente", "Mapatón activo:asistente", "Mapatón activo:voluntario"],
      );
      assert.ok(byEmail.items.every((item) => item.status === "pending" && item.fullName === "Ada Lovelace"));
      assert.equal(byEmail.items[0]?.eventName, "Mapatón activo");

      const byDocument = await search.search({
        kind: "document",
        countryCode: "co",
        docTypeCode: "cc",
        docNumber: "12.345.678-90",
      });
      assert.equal(byDocument.items.length, 3);
      assert.equal(await prisma.certificate.count({ where: { eventId: active.id, status: "pending" } }), 2);

      const activeRows = await prisma.certificate.findMany({ where: { eventId: active.id }, orderBy: { roleCode: "asc" } });
      const shownRevoked = activeRows[0];
      const erased = activeRows[1];
      assert.ok(shownRevoked && erased);
      await prisma.certificate.update({
        where: { id: shownRevoked.id },
        data: { status: "revoked", revokeReason: "Corrección de datos", revokedAt: new Date() },
      });
      await prisma.certificate.update({
        where: { id: erased.id },
        data: { status: "revoked", revokeReason: "data_erasure", revokedAt: new Date() },
      });
      const withRevoked = await search.search({ kind: "email", email: "ada@example.org" });
      assert.equal(withRevoked.items.some((item) => item.slug === shownRevoked.slug && item.status === "revoked"), true);
      assert.equal(withRevoked.items.some((item) => item.slug === erased.slug), false);

      const osmId = BigInt(Date.now());
      const profile = await prisma.osmProfile.create({
        data: { osmId, osmUsername: `ada-${osmId}`, email: "ada@example.org", linkedAt: new Date() },
      });
      profileId = profile.id;
      const badgeClass = await prisma.badgeClass.create({
        data: {
          code: `search-osm-${osmId}`,
          type: "osm_activity",
          name: "100 changesets",
          description: "Actividad en OpenStreetMap.",
          criteriaNarrative: "Al menos 100 changesets.",
          externalSource: "manual_import",
        },
      });
      classId = badgeClass.id;
      const badge = await prisma.badgeAssertion.create({
        data: {
          badgeClassId: badgeClass.id,
          osmProfileId: profile.id,
          recipientName: `ada-${osmId}`,
          recipientSalt: "salt",
          slug: `osm${String(osmId).slice(-13)}`,
          status: "issued",
          issuedAt: new Date(),
        },
      });
      const withBadge = await search.search({ kind: "email", email: "ADA@example.org" });
      assert.equal(withBadge.items.some((item) => item.kind === "osm_badge" && item.slug === badge.slug), true);
      await prisma.osmEmailLinkCode.create({
        data: {
          osmProfileId: profile.id,
          email: "Ada@Example.ORG",
          codeHash: "hash",
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const holder = await prisma.participant.findFirstOrThrow({ where: { eventId: active.id, email: "ada@example.org" } });
      await new EraseService(prisma, { async delete() {} } as StorageService).erase(adminId, holder.id, null);
      const forgotten = await search.search({ kind: "email", email: "ada@example.org" });
      assert.equal(forgotten.items.some((item) => item.slug === badge.slug), false);
      const unlinked = await prisma.osmProfile.findUniqueOrThrow({ where: { id: profile.id } });
      assert.equal(unlinked.email, null);
      assert.equal(unlinked.linkedAt, null);
      assert.equal(await prisma.osmEmailLinkCode.count({ where: { osmProfileId: profile.id } }), 0);
      await prisma.badgeAssertion.update({ where: { id: badge.id }, data: { status: "pending" } });
      const pendingHidden = await search.search({ kind: "email", email: "ada@example.org" });
      assert.equal(pendingHidden.items.some((item) => item.slug === badge.slug), false);
      const byDocumentAgain = await search.search({
        kind: "document",
        countryCode: "CO",
        docTypeCode: "CC",
        docNumber: "1234567890",
      });
      assert.equal(byDocumentAgain.items.some((item) => item.kind === "osm_badge"), false);

      const missing = await search.search({ kind: "email", email: "nadie@example.org" });
      assert.deepEqual(missing, { message: "No encontramos credenciales con esos datos.", items: [] });

      await assert.rejects(
        () => search.search({ kind: "document", countryCode: "CO", docTypeCode: "XX", docNumber: "1234567890" }),
        (error: unknown) => error instanceof BadRequestException,
      );
    } finally {
      for (const eventId of eventIds) {
        await prisma.certificate.deleteMany({ where: { eventId } });
        await prisma.participant.deleteMany({ where: { eventId } });
        await prisma.venue.deleteMany({ where: { eventId } });
        await prisma.event.update({ where: { id: eventId }, data: { defaultTemplateId: null } });
        await prisma.certificateTemplate.deleteMany({ where: { eventId } });
        await prisma.auditLog.deleteMany({ where: { entityId: eventId } });
        await prisma.event.delete({ where: { id: eventId } });
      }
      if (profileId) {
        await prisma.badgeAssertion.deleteMany({ where: { osmProfileId: profileId } });
        await prisma.osmProfile.delete({ where: { id: profileId } }).catch(() => undefined);
      }
      if (classId) {
        await prisma.badgeClass.delete({ where: { id: classId } }).catch(() => undefined);
      }
      if (adminId) {
        await prisma.adminUser.delete({ where: { id: adminId } });
      }
      await prisma.$disconnect();
    }
  });
});

async function readyEvent(
  events: EventsService,
  prisma: PrismaService,
  adminId: string,
  name: string,
  status: "draft" | "active",
) {
  const event = await events.create(adminId, {
    name,
    year: 2026,
    startDate: "2026-11-22",
    countryCode: "CO",
    allowedRoles: ["asistente", "voluntario", "ponente"],
  });
  const template = await prisma.certificateTemplate.create({
    data: { eventId: event.id, roleCode: null, name: "General", layout: { layers: [] } },
  });
  await prisma.event.update({ where: { id: event.id }, data: { defaultTemplateId: template.id } });
  if (status === "active") {
    return events.update(adminId, event.id, { status: "active" }, null);
  }
  return events.get(event.id);
}
