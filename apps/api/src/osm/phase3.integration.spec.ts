import "reflect-metadata";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { HttpException } from "@nestjs/common";
import { config as loadDotenv } from "dotenv";
import { minimalCertificateLayout } from "@certificados/shared";
import { loadEnv, type AppEnv } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { EventAccess } from "../events/event-access";
import { EventsService } from "../events/events.service";
import { ParticipantsService } from "../participants/participants.service";
import { SendLinkService } from "../certificates/send-link.service";
import type { OutboundMessage } from "../mail/outbound-mail";
import { OsmActivityService } from "./osm-activity.service";
import type { OsmDirectory } from "./osm-api";
import type { OsmUserSnapshot } from "./osm-user";
import { MapperService } from "./mapper.service";
import { hashToken } from "./mapper.service";
import { OsmOAuthClient } from "../auth/osm-oauth.client";

loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
const env = loadEnv();
const mailEnv = {
  ...env,
  SMTP_HOST: "smtp.example.org",
  SMTP_FROM: "",
  MAIL_FROM_DEFAULT: "State of the Map Latam <state@osmlatam.org>",
  MAIL_ALLOWED_DOMAINS: "osmlatam.org,osm.lat",
  SMTP_USER: "state@osmlatam.org",
  SMTP_PASS: "s3cret-value",
} as AppEnv;

describe("phase 3 osm activity", () => {
  const prisma = new PrismaService();
  const access = new EventAccess(prisma);
  const events = new EventsService(prisma, access, mailEnv);
  const participants = new ParticipantsService(env, prisma, access);
  const activity = new OsmActivityService(env, prisma);
  const links = new SendLinkService(mailEnv, prisma);
  const mappers = new MapperService(mailEnv, prisma, new OsmOAuthClient(env));

  it("imports by username, awards a linked mapper, lists only activity badges, and limits the certificate email", async () => {
    const stamp = Date.now();
    const importedId = String(stamp);
    const linkedId = String(stamp + 1);
    const quietId = String(stamp + 2);
    const linkedEmail = `fase3-${stamp}@example.org`;
    let eventId = "";
    let adminId = "";
    let classId = "";
    let ruleClassId = "";
    const sent: OutboundMessage[] = [];
    const mail = { async send(message: OutboundMessage) { sent.push(message); } };
    const users = new Map<string, OsmUserSnapshot>([
      [importedId, user(importedId, `csv-${stamp}`, 10)],
      [linkedId, user(linkedId, `linked-${stamp}`, 154)],
      [quietId, user(quietId, `quiet-${stamp}`, 500)],
    ]);
    const directory: OsmDirectory = {
      async resolveByName(username: string) {
        return [...users.values()].find((item) => item.displayName === username) ?? null;
      },
      async userById(id: string) {
        return users.get(id) ?? null;
      },
    };
    try {
      const admin = await prisma.adminUser.create({
        data: { osmId: BigInt(stamp + 9), osmUsername: `fase3-admin-${stamp}`, role: "admin" },
      });
      adminId = admin.id;
      const createdClass = await activity.createClass({
        code: `test-manual-${stamp}`,
        name: "Lista externa",
        description: "Otorgada por CSV.",
        criteriaNarrative: "El CSV nombra al usuario.",
        externalSource: "manual_import",
        criteriaRule: null,
      });
      classId = createdClass.id;
      const ruleClass = await activity.createClass({
        code: `test-changesets-100-${stamp}`,
        name: "100 changesets",
        description: "Al menos 100 changesets.",
        criteriaNarrative: "Conteo de la API de usuario.",
        externalSource: "osm_api",
        criteriaRule: { metric: "changesets_count", operator: ">=", value: 100 },
      });
      ruleClassId = ruleClass.id;

      const csv = [
        "osm_username;osm_id;earned_at;evidence_url",
        `csv-${stamp};${importedId};;https://www.openstreetmap.org/user/csv-${stamp}`,
        "nadie-fase3;;",
        `csv-${stamp};1;;`,
      ].join("\n");
      const first = await activity.importCsv(classId, csv, "awardees.csv", admin.id, null, directory);
      assert.equal(first.issued, 1);
      assert.equal(first.errors.length, 2);
      const second = await activity.importCsv(classId, `osm_username\ncsv-${stamp}\n`, "otra.csv", admin.id, null, directory);
      assert.equal(second.issued, 0);
      assert.equal(second.skipped, 1);
      const imported = await prisma.badgeAssertion.findFirst({
        where: { badgeClassId: classId, osmProfile: { osmId: BigInt(importedId) } },
      });
      assert.equal(imported?.status, "issued");
      assert.ok(imported?.slug);

      await prisma.osmProfile.create({
        data: { osmId: BigInt(linkedId), osmUsername: `linked-${stamp}`, email: linkedEmail, linkedAt: new Date() },
      });
      await prisma.osmProfile.create({ data: { osmId: BigInt(quietId), osmUsername: `quiet-${stamp}` } });
      const report = await activity.syncClass(ruleClassId, directory, "job", null);
      assert.equal(report.issued, 1);
      const linkedBadge = await prisma.badgeAssertion.findFirst({
        where: { badgeClassId: ruleClassId, osmProfile: { osmId: BigInt(linkedId) } },
      });
      const quietBadge = await prisma.badgeAssertion.findFirst({
        where: { badgeClassId: ruleClassId, osmProfile: { osmId: BigInt(quietId) } },
      });
      assert.equal(linkedBadge?.status, "issued");
      assert.equal(quietBadge, null);
      const job = await prisma.auditLog.findFirst({ where: { action: "osm_job_run", entityId: ruleClassId } });
      assert.equal((job?.metadata as { source?: string }).source, "job");
      assert.equal(job?.adminUserId, null);

      const found = await activity.searchPublic({ osmId: importedId }, directory);
      assert.equal(found.items.length, 1);
      assert.equal(found.items[0]?.slug, imported.slug);
      const empty = await activity.searchPublic({ osmUsername: `quiet-${stamp}` }, directory);
      assert.equal(empty.items.length, 0);
      assert.match(empty.message ?? "", /No hay insignias/);

      const draft = await events.create(admin.id, {
        name: "Fase 3",
        year: 2026,
        startDate: "2026-11-28",
        countryCode: "CO",
        allowedRoles: ["asistente"],
      });
      eventId = draft.id;
      const template = await prisma.certificateTemplate.create({
        data: { eventId, roleCode: null, name: "General", layout: minimalCertificateLayout() },
      });
      await prisma.event.update({ where: { id: eventId }, data: { defaultTemplateId: template.id } });
      await assert.rejects(
        () => events.update(admin.id, eventId, { mailFromName: "Gmail", mailFromAddress: "hola@gmail.com" }, null),
        (error: unknown) => JSON.stringify(error).includes("no está permitido"),
      );
      const saved = await events.update(
        admin.id,
        eventId,
        { mailFromName: "SotM Colombia", mailFromAddress: "sotmcol@osm.lat", replyTo: "hola@sotmcol.org" },
        null,
      );
      assert.equal(saved.mailFromAddress, "sotmcol@osm.lat");
      const person = await participants.create(eventId, { fullName: "Ada Lovelace", email: linkedEmail, roles: ["asistente"] });
      const certificate = person.certificates[0];
      assert.ok(certificate);
      await links.send(admin.id, certificate.id, null, mail);
      assert.match(sent[0]?.from ?? "", /SotM Colombia <sotmcol@osm.lat>/);
      assert.equal(sent[0]?.replyTo, "hola@sotmcol.org");
      assert.match(sent[0]?.text ?? "", new RegExp(`/c/${certificate.slug}`));
      await assert.rejects(
        () => links.send(admin.id, certificate.id, null, mail),
        (error: unknown) => error instanceof HttpException && error.getStatus() === 429,
      );
      await prisma.auditLog.deleteMany({ where: { action: "certificate_send_link", entityId: certificate.id } });
      await prisma.event.update({ where: { id: eventId }, data: { mailFromName: null, mailFromAddress: "sotmcol@osm.lat" } });
      await links.send(admin.id, certificate.id, null, mail);
      assert.match(sent.at(-1)?.from ?? "", /State of the Map Latam <sotmcol@osm.lat>/);
      await prisma.auditLog.deleteMany({ where: { action: "certificate_send_link", entityId: certificate.id } });
      await prisma.event.update({ where: { id: eventId }, data: { mailFromAddress: "hola@gmail.com" } });
      const beforeRejected = sent.length;
      await assert.rejects(
        () => links.send(admin.id, certificate.id, null, mail),
        (error: unknown) => JSON.stringify(error).includes("no está permitido"),
      );
      assert.equal(sent.length, beforeRejected);
      await prisma.event.update({
        where: { id: eventId },
        data: { mailFromName: "SotM Colombia", mailFromAddress: "sotmcol@osm.lat" },
      });
      const parallel = await Promise.allSettled([
        links.send(admin.id, certificate.id, null, mail),
        links.send(admin.id, certificate.id, null, mail),
      ]);
      assert.equal(parallel.filter((result) => result.status === "fulfilled").length, 1);
      assert.equal(parallel.filter((result) => result.status === "rejected").length, 1);
      await prisma.auditLog.deleteMany({ where: { action: "certificate_send_link", entityId: certificate.id } });
      const failing = {
        async send() {
          throw new Error("535 5.7.8 authentication failed for state@osmlatam.org s3cret-value");
        },
      };
      await assert.rejects(
        () => links.send(admin.id, certificate.id, null, failing),
        (error: unknown) => {
          if (!(error instanceof HttpException) || error.getStatus() !== 422) {
            return false;
          }
          const body = JSON.stringify(error.getResponse());
          return (
            body.includes("revisa que el remitente esté autorizado") &&
            !body.includes("s3cret-value") &&
            !body.includes("state@osmlatam.org")
          );
        },
      );
      const failedSend = await prisma.auditLog.findFirst({
        where: { action: "certificate_send_link_failed", entityId: certificate.id },
      });
      assert.ok(failedSend);
      assert.equal(JSON.stringify(failedSend.metadata).includes("s3cret-value"), false);
      assert.equal(JSON.stringify(failedSend.metadata).includes("state@osmlatam.org"), false);
      assert.equal(await prisma.auditLog.count({ where: { action: "certificate_send_link", entityId: certificate.id } }), 1);
      await prisma.auditLog.deleteMany({ where: { action: "certificate_send_link", entityId: certificate.id } });
      await links.send(admin.id, certificate.id, null, mail);

      const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
      const profile = await prisma.osmProfile.findUniqueOrThrow({ where: { osmId: BigInt(linkedId) } });
      await prisma.mapperSession.create({
        data: {
          id: randomUUID(),
          osmProfileId: profile.id,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const cookie = `${env.MAPPER_SESSION_COOKIE_NAME}=${token}`;
      await prisma.osmProfile.update({ where: { id: profile.id }, data: { email: null, linkedAt: null } });
      const unlinked = await mappers.me(cookie);
      assert.equal(unlinked.linked, false);
      assert.equal(unlinked.osmUsername, profile.osmUsername);
      assert.equal(unlinked.badges.some((item) => item.slug === linkedBadge?.slug), true);
      assert.equal(unlinked.certificates.length, 0);
      await mappers.requestCode(cookie, linkedEmail, mail, null);
      const code = /código es (\d{6})/.exec(sent.at(-1)?.text ?? "")?.[1];
      assert.ok(code);
      await mappers.confirmCode(cookie, linkedEmail, code);
      const view = await mappers.me(cookie);
      assert.equal(view.linked, true);
      assert.equal(view.certificates.some((item) => item.slug === certificate.slug), true);
      assert.equal(view.badges.some((item) => item.slug === linkedBadge?.slug), true);
      await prisma.event.update({ where: { id: eventId }, data: { deletedAt: new Date() } });
      const withdrawn = await mappers.me(cookie);
      assert.equal(withdrawn.certificates.some((item) => item.slug === certificate.slug), false);
      await prisma.event.update({ where: { id: eventId }, data: { deletedAt: null } });
    } finally {
      const profiles = await prisma.osmProfile.findMany({
        where: { osmId: { in: [BigInt(importedId), BigInt(linkedId), BigInt(quietId)] } },
      });
      const profileIds = profiles.map((profile) => profile.id);
      if (profileIds.length > 0) {
        await prisma.osmEmailLinkCode.deleteMany({ where: { osmProfileId: { in: profileIds } } });
        await prisma.mapperSession.deleteMany({ where: { osmProfileId: { in: profileIds } } });
        await prisma.badgeAssertion.deleteMany({ where: { osmProfileId: { in: profileIds } } });
        await prisma.osmProfile.deleteMany({ where: { id: { in: profileIds } } });
      }
      if (classId || ruleClassId) {
        await prisma.badgeImportBatch.deleteMany({ where: { badgeClassId: { in: [classId, ruleClassId].filter(Boolean) } } });
        await prisma.badgeClass.deleteMany({ where: { id: { in: [classId, ruleClassId].filter(Boolean) } } });
      }
      if (eventId) {
        await prisma.badgeAssertion.deleteMany({ where: { certificate: { eventId } } });
        await prisma.certificate.deleteMany({ where: { eventId } });
        await prisma.participant.deleteMany({ where: { eventId } });
        await prisma.badgeClass.deleteMany({ where: { eventId } });
        await prisma.event.update({ where: { id: eventId }, data: { defaultTemplateId: null } }).catch(() => undefined);
        await prisma.certificateTemplate.deleteMany({ where: { eventId } });
        await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: eventId }, { adminUserId: adminId }, { entityId: classId }, { entityId: ruleClassId }] } });
        await prisma.event.delete({ where: { id: eventId } }).catch(() => undefined);
      }
      if (adminId) {
        await prisma.auditLog.deleteMany({ where: { adminUserId: adminId } });
        await prisma.adminUser.delete({ where: { id: adminId } }).catch(() => undefined);
      }
      await prisma.$disconnect();
    }
  });
});

function user(id: string, displayName: string, changesets: number): OsmUserSnapshot {
  return { id, displayName, accountCreated: "2015-01-01T00:00:00Z", changesets, traces: 1 };
}
