import "reflect-metadata";
import { randomUUID } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { config as loadDotenv } from "dotenv";
import { ForbiddenException } from "@nestjs/common";
import { loadEnv } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { OsmOAuthClient } from "../auth/osm-oauth.client";
import { EventAccess } from "../events/event-access";
import { EventsService } from "../events/events.service";
import { ParticipantsService } from "../participants/participants.service";
import { EraseService } from "../participants/erase.service";
import { StorageService } from "../storage/storage.service";
import { hashToken, MapperService } from "../osm/mapper.service";
import { AdminRoleGuard } from "../audit/admin-role.guard";
import { ContactConsentService } from "./contact-consent.service";

loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
const env = loadEnv();

const header = "full_name;email;country_code;doc_type;doc_number;role;activity_title;venue_code";

describe("contact consent", () => {
  const prisma = new PrismaService();
  const consents = new ContactConsentService(env, prisma);
  const access = new EventAccess(prisma);
  const events = new EventsService(prisma, access);
  const participants = new ParticipantsService(env, prisma, access, undefined, consents);
  const erase = new EraseService(prisma, { async delete() {} } as StorageService, consents);
  const mappers = new MapperService(
    {
      ...env,
      SMTP_HOST: "smtp.example.org",
      MAIL_FROM_DEFAULT: "Certificados <consent@example.org>",
      SMTP_FROM: "consent@example.org",
      MAIL_ALLOWED_DOMAINS: `${env.MAIL_ALLOWED_DOMAINS},example.org`,
    },
    prisma,
    new OsmOAuthClient(env),
    consents,
  );
  const eventIds: string[] = [];
  const adminIds: string[] = [];
  const profileIds: string[] = [];
  const emails: string[] = [];

  after(async () => {
    try {
      if (emails.length > 0) {
        const rows = await prisma.contactConsent.findMany({ where: { email: { in: emails } }, select: { id: true } });
        if (rows.length > 0) {
          await prisma.auditLog.deleteMany({ where: { entityId: { in: rows.map((row) => row.id) } } });
        }
        await prisma.contactConsent.deleteMany({ where: { email: { in: emails } } });
      }
      for (const profileId of profileIds) {
        await prisma.mapperSession.deleteMany({ where: { osmProfileId: profileId } });
        await prisma.osmEmailLinkCode.deleteMany({ where: { osmProfileId: profileId } });
        await prisma.osmProfile.deleteMany({ where: { id: profileId } });
      }
      for (const eventId of eventIds) {
        await removeEvent(prisma, eventId);
      }
    } finally {
      if (adminIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { adminUserId: { in: adminIds } } });
        await prisma.adminUser.deleteMany({ where: { id: { in: adminIds } } });
      }
      await prisma.$disconnect();
    }
  });

async function removeEvent(prisma: PrismaService, eventId: string): Promise<void> {
  await prisma.certificate.updateMany({ where: { eventId }, data: { replacedById: null } });
  const certificates = await prisma.certificate.findMany({ where: { eventId }, select: { id: true } });
  const people = await prisma.participant.findMany({ where: { eventId }, select: { id: true } });
  const entityIds = [eventId, ...people.map((person) => person.id), ...certificates.map((certificate) => certificate.id)];
  await prisma.auditLog.deleteMany({ where: { entityId: { in: entityIds } } });
  await prisma.certificate.deleteMany({ where: { eventId } });
  await prisma.participant.deleteMany({ where: { eventId } });
  await prisma.badgeClass.deleteMany({ where: { eventId } });
  await prisma.event.update({ where: { id: eventId }, data: { defaultTemplateId: null } }).catch(() => undefined);
  await prisma.certificateTemplate.deleteMany({ where: { eventId } });
  await prisma.event.delete({ where: { id: eventId } }).catch(() => undefined);
}

  it("records the mapper choice only after the code is confirmed, and lets them withdraw it", async () => {
    const stamp = Date.now();
    const email = `consent-${stamp}@example.org`;
    emails.push(email);
    const token = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
    const profile = await prisma.osmProfile.create({ data: { osmId: BigInt(stamp), osmUsername: `consent-${stamp}` } });
    profileIds.push(profile.id);
    await prisma.mapperSession.create({
      data: { id: randomUUID(), osmProfileId: profile.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60_000) },
    });
    const cookie = `${env.MAPPER_SESSION_COOKIE_NAME}=${token}`;
    let sent = "";
    await mappers.requestCode(cookie, email, { async send(message) { sent = message.text; } }, "198.51.100.10");
    assert.equal(await prisma.contactConsent.count({ where: { email } }), 0);
    const code = sent.match(/\d{6}/)?.[0] ?? "";
    await mappers.confirmCode(cookie, email, code, "198.51.100.10");
    assert.equal(await prisma.contactConsent.count({ where: { email } }), 0);

    await mappers.requestCode(cookie, email, { async send(message) { sent = message.text; } }, "198.51.100.10", true);
    assert.equal(await prisma.contactConsent.count({ where: { email } }), 0);
    const second = sent.match(/\d{6}/)?.[0] ?? "";
    await mappers.confirmCode(cookie, email, second, "198.51.100.10");
    const granted = await prisma.contactConsent.findUniqueOrThrow({ where: { email } });
    assert.equal(granted.accepted, true);
    assert.equal(granted.source, "me");
    const view = await mappers.me(cookie);
    assert.equal(view.contact?.accepted, true);
    assert.match(view.contact?.acceptedOn ?? "", /\d/);

    const change = await prisma.auditLog.findFirstOrThrow({ where: { action: "contact_consent_change", entityId: granted.id } });
    const metadata = JSON.stringify(change.metadata);
    assert.equal(metadata.includes(email), false);
    assert.match(metadata, /c\*\*@example\.org/);

    const withdrawn = await mappers.setContactConsent(cookie, false, "198.51.100.10");
    assert.equal(withdrawn.accepted, false);
    assert.equal((await prisma.contactConsent.findUniqueOrThrow({ where: { email } })).accepted, false);
    const again = await mappers.setContactConsent(cookie, true, "198.51.100.10");
    assert.equal(again.accepted, true);
    assert.equal(await prisma.auditLog.count({ where: { action: "contact_consent_change", entityId: granted.id } }), 3);
  });

  it("imports the optional column and exports only the people who accepted", async () => {
    const stamp = Date.now();
    const admin = await prisma.adminUser.create({ data: { osmId: BigInt(stamp + 1), osmUsername: "consent-admin", role: "admin" } });
    const editor = await prisma.adminUser.create({ data: { osmId: BigInt(stamp + 2), osmUsername: "consent-editor", role: "editor" } });
    adminIds.push(admin.id, editor.id);
    const event = await events.create(admin.id, {
      name: `Consent ${stamp}`,
      year: 2026,
      startDate: "2026-12-01",
      countryCode: "CO",
      allowedRoles: ["asistente"],
    });
    eventIds.push(event.id);
    const template = await prisma.certificateTemplate.create({
      data: { eventId: event.id, roleCode: null, name: "General", layout: { layers: [] } },
    });
    await prisma.event.update({ where: { id: event.id }, data: { defaultTemplateId: template.id } });
    const acceptedEmail = `si-${stamp}@example.org`;
    const declinedEmail = `no-${stamp}@example.org`;
    const silentEmail = `sin-${stamp}@example.org`;
    emails.push(acceptedEmail, declinedEmail, silentEmail);

    const doc = String(stamp).slice(-8);
    const without = await participants.importCsv(
      event.id,
      Buffer.from(`${header}\nAda;${silentEmail};CO;CC;1${doc};asistente;;\n`),
      "sin.csv",
      admin.id,
      "198.51.100.20",
    );
    assert.equal(without.participantCount, 1);
    assert.equal(await prisma.contactConsent.count({ where: { email: silentEmail } }), 0);

    const withColumn = await participants.importCsv(
      event.id,
      Buffer.from(`${header};acepta_contacto\nBea;${acceptedEmail};CO;CC;2${doc};asistente;;;si\nCiro;${declinedEmail};CO;CC;3${doc};asistente;;;no\n`),
      "con.csv",
      admin.id,
      "198.51.100.20",
    );
    assert.equal(withColumn.participantCount, 2);
    const row = await prisma.contactConsent.findUniqueOrThrow({ where: { email: acceptedEmail } });
    assert.equal(row.accepted, true);
    assert.equal(row.source, "csv");
    assert.equal(await prisma.contactConsent.count({ where: { email: declinedEmail } }), 0);
    await prisma.participant.updateMany({ where: { email: acceptedEmail }, data: { fullName: "=cmd" } });

    const csv = await consents.exportCsv(admin.id, "198.51.100.20");
    assert.equal(csv.startsWith("\uFEFFcorreo;nombre;fecha;origen\n"), true);
    assert.equal(csv.includes(acceptedEmail), true);
    assert.equal(csv.includes(silentEmail), false);
    assert.equal(csv.includes(declinedEmail), false);
    assert.equal(csv.includes(`"'=cmd"`), true);
    const exported = await prisma.auditLog.findFirstOrThrow({ where: { action: "contact_consent_export", adminUserId: admin.id } });
    assert.equal(JSON.stringify(exported.metadata).includes("@"), false);

    const guard = new AdminRoleGuard();
    assert.throws(
      () => guard.canActivate({ switchToHttp: () => ({ getRequest: () => ({ adminUser: editor }) }) } as never),
      (error: unknown) => error instanceof ForbiddenException,
    );

    const person = await prisma.participant.findFirstOrThrow({ where: { email: acceptedEmail } });
    await erase.erase(admin.id, person.id, "198.51.100.20");
    assert.equal(await prisma.contactConsent.count({ where: { email: acceptedEmail } }), 0);
  });
});
