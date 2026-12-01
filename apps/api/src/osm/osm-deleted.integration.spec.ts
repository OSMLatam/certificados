import "reflect-metadata";
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { config as loadDotenv } from "dotenv";
import { loadEnv } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { OsmAccountDeleted, type OsmDirectory } from "./osm-api";
import { OsmActivityService } from "./osm-activity.service";

loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
const env = loadEnv();

describe("deleted OSM accounts", () => {
  const prisma = new PrismaService();
  const activity = new OsmActivityService(env, prisma);

  it("marks a 410 account, keeps its badges, and leaves it out of the job", async () => {
    const stamp = Date.now();
    const deletedId = String(stamp);
    const livingId = String(stamp + 1);
    let adminId = "";
    let classId = "";
    const directory: OsmDirectory = {
      async resolveByName() {
        return null;
      },
      async userById(id: string) {
        if (id === deletedId) {
          throw new OsmAccountDeleted(deletedId);
        }
        return null;
      },
    };
    try {
      const admin = await prisma.adminUser.create({
        data: { osmId: BigInt(stamp + 9), osmUsername: `deleted-admin-${stamp}`, role: "admin" },
      });
      adminId = admin.id;
      const badgeClass = await activity.createClass({
        code: `test-deleted-${stamp}`,
        name: "Cambios",
        description: "Regla de prueba.",
        criteriaNarrative: "Changesets.",
        externalSource: "osm_api",
        criteriaRule: { metric: "changesets_count", operator: ">=", value: 1 },
      });
      classId = badgeClass.id;
      const profile = await prisma.osmProfile.create({
        data: { osmId: BigInt(deletedId), osmUsername: `gone-${stamp}`, email: `gone-${stamp}@example.org`, linkedAt: new Date() },
      });
      await prisma.osmProfile.create({
        data: { osmId: BigInt(livingId), osmUsername: `alive-${stamp}`, email: `alive-${stamp}@example.org`, linkedAt: new Date() },
      });
      const badge = await prisma.badgeAssertion.create({
        data: {
          badgeClassId: classId,
          osmProfileId: profile.id,
          recipientName: `gone-${stamp}`,
          recipientSalt: "ab",
          status: "issued",
          issuedAt: new Date(),
          slug: `gone${String(stamp).slice(-8)}`,
        },
      });
      const first = await activity.syncClass(classId, directory, "job", null);
      assert.equal(first.considered, 2);
      assert.equal(first.skipped, 2);
      assert.equal(first.failed, 0);
      const marked = await prisma.osmProfile.findUniqueOrThrow({ where: { id: profile.id } });
      assert.ok(marked.osmDeletedAt);
      assert.equal(marked.email, `gone-${stamp}@example.org`);
      const second = await activity.syncClass(classId, directory, "job", null);
      assert.equal(second.considered, 1);
      assert.equal(second.failed, 0);
      const listed = await activity.searchPublic({ osmUsername: `gone-${stamp}` }, directory);
      assert.equal(listed.items[0]?.slug, badge.slug);
      const imported = await activity.importCsv(
        classId,
        `osm_username;osm_id\ngone-${stamp};${deletedId}\n`,
        "borrados.csv",
        admin.id,
        null,
        directory,
      );
      assert.equal(imported.issued, 0);
      assert.equal(imported.errors[0]?.message, "La cuenta de OpenStreetMap está borrada.");
      assert.equal(await prisma.badgeAssertion.count({ where: { osmProfileId: profile.id } }), 1);
    } finally {
      const profiles = await prisma.osmProfile.findMany({
        where: { osmId: { in: [BigInt(deletedId), BigInt(livingId)] } },
      });
      const profileIds = profiles.map((profile) => profile.id);
      if (profileIds.length > 0) {
        await prisma.badgeAssertion.deleteMany({ where: { osmProfileId: { in: profileIds } } });
        await prisma.osmProfile.deleteMany({ where: { id: { in: profileIds } } });
      }
      if (classId) {
        await prisma.auditLog.deleteMany({ where: { entityId: classId } });
        await prisma.badgeImportBatch.deleteMany({ where: { badgeClassId: classId } });
        await prisma.badgeClass.delete({ where: { id: classId } }).catch(() => undefined);
      }
      if (adminId) {
        await prisma.auditLog.deleteMany({ where: { adminUserId: adminId } });
        await prisma.adminUser.delete({ where: { id: adminId } }).catch(() => undefined);
      }
      await prisma.$disconnect();
    }
  });
});
