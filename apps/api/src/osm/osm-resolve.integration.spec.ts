import "reflect-metadata";
import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { config as loadDotenv } from "dotenv";
import { loadEnv } from "../config/env";
import { PrismaService } from "../prisma/prisma.service";
import { OsmApiClient } from "./osm-api";
import { OsmActivityService } from "./osm-activity.service";

loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
const env = loadEnv();

type Person = { id: string; displayName: string; changesets: number; hasChangesets: boolean };

describe("OSM awardee resolution", { concurrency: 1 }, () => {
  const prisma = new PrismaService();
  const activity = new OsmActivityService(env, prisma);

  it("imports by id, a known username, or a changeset, and notes a renamed user", { timeout: 60_000 }, async () => {
    const stamp = String(Date.now());
    const silentId = `${stamp}1`;
    const localId = `${stamp}2`;
    const panelId = `${stamp}3`;
    const editorId = `${stamp}4`;
    const renamedId = `${stamp}5`;
    const staleId = `${stamp}6`;
    const adminOsmId = `${stamp}8`;
    const people: Person[] = [
      { id: silentId, displayName: `sin-${stamp}`, changesets: 0, hasChangesets: false },
      { id: localId, displayName: `Local-${stamp}`, changesets: 0, hasChangesets: false },
      { id: panelId, displayName: `Panel-${stamp}`, changesets: 0, hasChangesets: false },
      { id: editorId, displayName: `editor-${stamp}`, changesets: 40, hasChangesets: true },
      { id: renamedId, displayName: `Ahora-${stamp}`, changesets: 3, hasChangesets: false },
      { id: staleId, displayName: `NuevoLocal-${stamp}`, changesets: 0, hasChangesets: false },
    ];
    const calls: { url: string; userAgent: string | null }[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, userAgent: new Headers(init?.headers).get("user-agent") });
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/changesets")) {
        const person = people.find((item) => item.displayName.toLowerCase() === (parsed.searchParams.get("display_name") ?? "").toLowerCase());
        if (!person) {
          return new Response("not found", { status: 404 });
        }
        if (!person.hasChangesets) {
          return new Response("<osm version=\"0.6\"></osm>", { status: 200 });
        }
        const xml = `<osm version="0.6"><changeset id="9" user="${person.displayName}" uid="${person.id}" created_at="2024-01-01T00:00:00Z" open="false"><discussion><comment uid="1" user="other" date="2024-01-02T00:00:00Z">hola</comment></discussion></changeset></osm>`;
        return new Response(xml, { status: 200 });
      }
      const id = parsed.pathname.split("/").pop() ?? "";
      const person = people.find((item) => item.id === id);
      if (!person) {
        return new Response("not found", { status: 404 });
      }
      const xml = `<?xml version="1.0" encoding="UTF-8"?><osm version="0.6"><user id="${person.id}" display_name="${person.displayName}" account_created="2015-01-01T00:00:00Z"><changesets count="${person.changesets}"/><traces count="0"/></user></osm>`;
      return new Response(xml, { status: 200 });
    };

    let classId = "";
    let adminId = "";
    let panelAdminId = "";
    const osmIds = [silentId, localId, panelId, editorId, renamedId, staleId].map((id) => BigInt(id));
    try {
      const admin = await prisma.adminUser.create({
        data: { osmId: BigInt(adminOsmId), osmUsername: `import-${stamp}`, role: "admin" },
      });
      adminId = admin.id;
      const panel = await prisma.adminUser.create({
        data: { osmId: BigInt(panelId), osmUsername: `Panel-${stamp}` },
      });
      panelAdminId = panel.id;
      await prisma.osmProfile.create({ data: { osmId: BigInt(localId), osmUsername: `Local-${stamp}` } });
      await prisma.osmProfile.create({ data: { osmId: BigInt(staleId), osmUsername: `viejo-local-${stamp}` } });
      const created = await activity.createClass({
        code: `test-resolve-${stamp}`,
        name: "Lista resuelta",
        description: "Otorgada por CSV.",
        criteriaNarrative: "El CSV nombra al usuario.",
        externalSource: "manual_import",
        criteriaRule: null,
      });
      classId = created.id;
      const directory = new OsmApiClient(env);
      const csv = [
        "osm_username;osm_id;earned_at;evidence_url",
        `sin-${stamp};;`,
        `sin-${stamp};${silentId};;`,
        `local-${stamp};;`,
        `panel-${stamp};;`,
        `editor-${stamp};;`,
        `fantasma-${stamp};;`,
        `viejo-${stamp};${renamedId};;`,
        `ahora-${stamp};${renamedId};;`,
        `viejo-local-${stamp};;`,
        `viejo-local-${stamp};${staleId};;`,
      ].join("\n");
      const report = await activity.importCsv(classId, csv, "awardees.csv", admin.id, null, directory);
      assert.equal(report.rowsTotal, 10);
      assert.equal(report.issued, 6);
      assert.equal(report.skipped, 1);
      assert.deepEqual(
        report.errors.map((error) => error.message),
        [
          `No se pudo identificar a «sin-${stamp}» por nombre (puede no tener ediciones). Agrega su osm_id en el CSV.`,
          `No se pudo identificar a «fantasma-${stamp}» por nombre (puede no tener ediciones). Agrega su osm_id en el CSV.`,
          `El osm_id no corresponde a «viejo-${stamp}».`,
        ],
      );
      assert.deepEqual(report.notes, [
        { row: 10, message: `El usuario ahora se llama «NuevoLocal-${stamp}».` },
        { row: 11, message: `El usuario ahora se llama «NuevoLocal-${stamp}».` },
      ]);
      const base = env.OSM_API_BASE_URL.replace(/\/$/, "");
      assert.deepEqual(
        calls.map((call) => call.url),
        [
          `${base}/changesets?display_name=sin-${stamp}&limit=1`,
          `${base}/user/${silentId}`,
          `${base}/user/${localId}`,
          `${base}/user/${panelId}`,
          `${base}/changesets?display_name=editor-${stamp}&limit=1`,
          `${base}/user/${editorId}`,
          `${base}/changesets?display_name=fantasma-${stamp}&limit=1`,
          `${base}/user/${renamedId}`,
          `${base}/user/${renamedId}`,
          `${base}/user/${staleId}`,
          `${base}/user/${staleId}`,
        ],
      );
      assert.equal(calls.every((call) => call.userAgent === env.OSM_API_USER_AGENT), true);
      assert.equal(calls.some((call) => /\/user\/\D/.test(call.url)), false);

      const renamed = await prisma.badgeAssertion.findFirst({
        where: { badgeClassId: classId, osmProfile: { osmId: BigInt(renamedId) } },
      });
      assert.equal(renamed?.recipientName, `Ahora-${stamp}`);
      assert.match(renamed?.evidenceUrl ?? "", new RegExp(`Ahora-${stamp}`));
      const localBadge = await prisma.badgeAssertion.findFirst({
        where: { badgeClassId: classId, osmProfile: { osmId: BigInt(localId) } },
      });
      assert.equal(localBadge?.recipientName, `Local-${stamp}`);

      const editor = people.find((item) => item.id === editorId);
      assert.ok(editor);
      editor.displayName = `AhoraEditor-${stamp}`;
      const found = await activity.searchPublic({ osmUsername: `AhoraEditor-${stamp}` }, directory);
      assert.equal(found.items.length, 1);
      assert.equal("osmUsername" in found ? found.osmUsername : "", `AhoraEditor-${stamp}`);
      const updated = await prisma.osmProfile.findUniqueOrThrow({ where: { osmId: BigInt(editorId) } });
      assert.equal(updated.osmUsername, `AhoraEditor-${stamp}`);
      const empty = await activity.searchPublic({ osmUsername: `fantasma-${stamp}` }, directory);
      assert.equal(empty.items.length, 0);
      assert.match(empty.message ?? "", /No hay insignias/);
      const beforeLocal = calls.length;
      const localHit = await activity.searchPublic({ osmUsername: `LOCAL-${stamp}` }, directory);
      assert.equal(localHit.items.length, 1);
      assert.deepEqual(
        calls.slice(beforeLocal).map((call) => call.url),
        [`${base}/user/${localId}`],
      );
      await assert.rejects(
        () => activity.searchPublic({ osmUsername: `local-${stamp}`, osmId: "1" }, directory),
        (error: unknown) => JSON.stringify(error).includes("no coincide"),
      );
    } finally {
      globalThis.fetch = original;
      const profiles = await prisma.osmProfile.findMany({ where: { osmId: { in: osmIds } } });
      const profileIds = profiles.map((profile) => profile.id);
      if (profileIds.length > 0) {
        await prisma.mapperSession.deleteMany({ where: { osmProfileId: { in: profileIds } } });
        await prisma.badgeAssertion.deleteMany({ where: { osmProfileId: { in: profileIds } } });
        await prisma.osmProfile.deleteMany({ where: { id: { in: profileIds } } });
      }
      if (classId) {
        await prisma.badgeImportBatch.deleteMany({ where: { badgeClassId: classId } });
        await prisma.auditLog.deleteMany({ where: { entityId: classId } });
        await prisma.badgeClass.deleteMany({ where: { id: classId } });
      }
      if (adminId) {
        await prisma.auditLog.deleteMany({ where: { adminUserId: adminId } });
        await prisma.adminUser.delete({ where: { id: adminId } }).catch(() => undefined);
      }
      if (panelAdminId) {
        await prisma.adminUser.delete({ where: { id: panelAdminId } }).catch(() => undefined);
      }
      await prisma.$disconnect();
    }
  });
});
