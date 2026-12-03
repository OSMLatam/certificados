import { randomBytes } from "node:crypto";
import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createPermalinkSlug } from "@certificados/shared";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { validationFailed } from "../common/http";
import { PrismaService } from "../prisma/prisma.service";
import { OsmAccountDeleted, type OsmDirectory } from "./osm-api";
import { readCriteriaRule, ruleMatches, type OsmUserSnapshot } from "./osm-user";
import { namesDiffer, rememberedUsername } from "./osm-username";

const METRICS = new Set([
  "account_age_years",
  "changesets_count",
  "traces_count",
  "mapping_days",
  "diary_entries",
  "friends_count",
  "notes_opened",
  "notes_closed",
]);

const NO_ACTIVITY_BADGES =
  "No hay insignias de actividad para ese usuario. Para obtenerlas hay que registrarse en Mi cuenta y vincular el correo.";

export type AwardeeReport = {
  rowsTotal: number;
  issued: number;
  skipped: number;
  errors: { row: number; message: string }[];
  notes: { row: number; message: string }[];
};

export type SyncReport = {
  classId: string;
  considered: number;
  issued: number;
  skipped: number;
  failed: number;
};

@Injectable()
export class OsmActivityService {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  requireOsm(): void {
    if (this.env.INSTANCE !== "osm_lat") {
      throw new NotFoundException("Esta instancia no emite insignias de actividad en OpenStreetMap.");
    }
  }

  async listClasses() {
    this.requireOsm();
    const items = await this.prisma.badgeClass.findMany({
      where: { type: "osm_activity" },
      orderBy: { code: "asc" },
    });
    return { items: items.map(toClass) };
  }

  async createClass(body: ClassInput) {
    this.requireOsm();
    const data = classData(body);
    try {
      const created = await this.prisma.badgeClass.create({ data: { ...data, type: "osm_activity" } });
      return toClass(created);
    } catch (error) {
      if (isUnique(error)) {
        throw validationFailed([{ field: "code", message: "Ya existe una insignia con ese código." }]);
      }
      throw error;
    }
  }

  async updateClass(id: string, body: Partial<ClassInput>) {
    this.requireOsm();
    const current = await this.prisma.badgeClass.findFirst({ where: { id, type: "osm_activity" } });
    if (!current) {
      throw new NotFoundException();
    }
    const data = classData({
      code: body.code ?? current.code,
      name: body.name ?? current.name,
      description: body.description ?? current.description,
      criteriaNarrative: body.criteriaNarrative ?? current.criteriaNarrative,
      externalSource: body.externalSource ?? (current.externalSource === "certificate_sync" ? "manual_import" : current.externalSource),
      criteriaRule: body.criteriaRule === undefined ? readCriteriaRule(current.criteriaRule) : body.criteriaRule,
      isActive: body.isActive ?? current.isActive,
    });
    const updated = await this.prisma.badgeClass.update({
      where: { id },
      data: { name: data.name, description: data.description, criteriaNarrative: data.criteriaNarrative, criteriaRule: data.criteriaRule, externalSource: data.externalSource, isActive: data.isActive },
    });
    return toClass(updated);
  }

  templateCsv(): string {
    this.requireOsm();
    return "osm_username;osm_id;earned_at;evidence_url\n";
  }

  async importCsv(
    classId: string,
    csv: string,
    filename: string,
    adminUserId: string,
    ipAddress: string | null,
    directory: OsmDirectory,
  ): Promise<AwardeeReport> {
    this.requireOsm();
    const badgeClass = await this.prisma.badgeClass.findFirst({ where: { id: classId, type: "osm_activity" } });
    if (!badgeClass) {
      throw new NotFoundException();
    }
    const rows = parseAwardeeCsv(csv);
    const report: AwardeeReport = { rowsTotal: rows.length, issued: 0, skipped: 0, errors: [], notes: [] };
    for (const row of rows) {
      if (row.error) {
        report.errors.push({ row: row.line, message: row.error });
        continue;
      }
      try {
        const resolved = await this.resolveAwardee(row, directory);
        if (resolved.error || !resolved.user) {
          report.errors.push({ row: row.line, message: resolved.error ?? "No se pudo resolver el usuario en OpenStreetMap." });
          continue;
        }
        const outcome = await this.issue(badgeClass.id, resolved.user, row.earnedAt ?? new Date(), row.evidenceUrl);
        if (resolved.note) {
          report.notes.push({ row: row.line, message: resolved.note });
        }
        if (outcome === "issued") {
          report.issued += 1;
        } else {
          report.skipped += 1;
        }
      } catch (error) {
        if (error instanceof OsmAccountDeleted) {
          await this.markDeleted(error.osmId ?? row.osmId);
          report.errors.push({ row: row.line, message: "La cuenta de OpenStreetMap está borrada." });
          continue;
        }
        report.errors.push({ row: row.line, message: "No se pudo resolver el usuario en OpenStreetMap." });
      }
    }
    if (report.issued > 0 || report.skipped > 0) {
      await this.prisma.badgeImportBatch.create({
        data: {
          badgeClassId: badgeClass.id,
          sourceFilename: filename,
          rowsTotal: report.rowsTotal,
          rowsIssued: report.issued,
          rowsSkipped: report.skipped,
          adminUserId,
        },
      });
      await this.prisma.auditLog.create({
        data: {
          adminUserId,
          action: "badge_awardees_import",
          entityType: "badge_class",
          entityId: badgeClass.id,
          ipAddress,
          metadata: { row_count: report.issued, filename },
        },
      });
    }
    return report;
  }

  async syncClass(classId: string, directory: OsmDirectory, source: "job" | "admin", adminUserId: string | null): Promise<SyncReport> {
    this.requireOsm();
    const badgeClass = await this.prisma.badgeClass.findFirst({ where: { id: classId, type: "osm_activity", isActive: true } });
    if (!badgeClass) {
      throw new NotFoundException();
    }
    return this.evaluate(badgeClass, directory, source, adminUserId);
  }

  async syncLinked(directory: OsmDirectory): Promise<SyncReport[]> {
    this.requireOsm();
    const classes = await this.prisma.badgeClass.findMany({
      where: { type: "osm_activity", isActive: true, externalSource: "osm_api" },
    });
    const reports: SyncReport[] = [];
    for (const badgeClass of classes) {
      reports.push(await this.evaluate(badgeClass, directory, "job", null));
    }
    return reports;
  }

  async searchPublic(input: { osmId?: string; osmUsername?: string }, directory: OsmDirectory) {
    this.requireOsm();
    let user: OsmUserSnapshot | null = null;
    if (input.osmUsername) {
      try {
        user = await this.resolveByUsername(input.osmUsername, directory);
      } catch (error) {
        if (!(error instanceof OsmAccountDeleted)) {
          throw error;
        }
        await this.markDeleted(error.osmId);
        const kept = error.osmId
          ? await this.prisma.osmProfile.findUnique({ where: { osmId: BigInt(error.osmId) } })
          : null;
        user = kept
          ? { id: kept.osmId.toString(), displayName: kept.osmUsername, accountCreated: "", changesets: 0, traces: 0 }
          : null;
      }
      if (!user) {
        return { message: NO_ACTIVITY_BADGES, items: [] as PublicHit[] };
      }
      if (input.osmId && input.osmId !== user.id) {
        throw validationFailed([{ field: "osmId", message: "El osm_id no coincide con el usuario." }]);
      }
    } else if (input.osmId) {
      user = { id: input.osmId, displayName: input.osmId, accountCreated: "", changesets: 0, traces: 0 };
      const profile = await this.prisma.osmProfile.findUnique({ where: { osmId: BigInt(input.osmId) } });
      if (profile) {
        user.displayName = profile.osmUsername;
      }
    } else {
      throw validationFailed([{ field: "osmId", message: "Escribe un osm_id o un nombre de usuario." }]);
    }
    const profile = await this.prisma.osmProfile.findUnique({ where: { osmId: BigInt(user.id) } });
    if (!profile) {
      return { message: NO_ACTIVITY_BADGES, items: [] as PublicHit[] };
    }
    if (namesDiffer(profile.osmUsername, user.displayName) && input.osmUsername) {
      const names = rememberedUsername(profile.osmUsername, profile.previousUsernames, user.displayName);
      await this.prisma.osmProfile.update({
        where: { id: profile.id },
        data: { ...names, osmUsernameUpdatedAt: new Date() },
      });
    }
    const rows = await this.prisma.badgeAssertion.findMany({
      where: { osmProfileId: profile.id, status: { not: "pending" }, badgeClass: { type: "osm_activity" } },
      include: { badgeClass: true },
      orderBy: { issuedAt: "desc" },
    });
    if (rows.length === 0) {
      return { message: NO_ACTIVITY_BADGES, items: [] as PublicHit[] };
    }
    return {
      osmId: user.id,
      osmUsername: input.osmUsername ? user.displayName : profile.osmUsername,
      items: rows.map((row) => ({
        slug: row.slug,
        name: row.badgeClass.name,
        status: row.status,
        issuedAt: row.issuedAt ? row.issuedAt.toISOString() : null,
      })),
    };
  }

  private async resolveAwardee(
    row: ParsedRow,
    directory: OsmDirectory,
  ): Promise<{ user: OsmUserSnapshot | null; note: string | null; error: string | null }> {
    if (row.osmId) {
      const user = await directory.userById(row.osmId);
      if (!user) {
        return { user: null, note: null, error: `No existe el usuario OSM «${row.osmId}».` };
      }
      if (!namesDiffer(user.displayName, row.username)) {
        return { user, note: null, error: null };
      }
      if (await this.knownPreviousName(row.osmId, row.username)) {
        return { user, note: renameNote(user.displayName, row.username), error: null };
      }
      return { user: null, note: null, error: `El osm_id no corresponde a «${row.username}».` };
    }
    const user = await this.resolveByUsername(row.username, directory);
    if (!user) {
      return {
        user: null,
        note: null,
        error: `No se pudo identificar a «${row.username}» por nombre (puede no tener ediciones). Agrega su osm_id en el CSV.`,
      };
    }
    return { user, note: renameNote(user.displayName, row.username), error: null };
  }

  private async resolveByUsername(username: string, directory: OsmDirectory): Promise<OsmUserSnapshot | null> {
    const knownId = await this.knownOsmId(username);
    if (knownId) {
      return directory.userById(knownId);
    }
    return directory.resolveByName(username);
  }

  private async knownOsmId(username: string): Promise<string | null> {
    const name = username.trim();
    if (!name) {
      return null;
    }
    const matches = { equals: name, mode: "insensitive" as const };
    const admin = await this.prisma.adminUser.findFirst({
      where: { osmUsername: matches },
      select: { osmId: true },
    });
    if (admin) {
      return admin.osmId.toString();
    }
    const profile = await this.prisma.osmProfile.findFirst({
      where: { osmUsername: matches },
      select: { osmId: true },
    });
    return profile ? profile.osmId.toString() : null;
  }

  private async evaluate(
    badgeClass: { id: string; criteriaRule: Prisma.JsonValue | null },
    directory: OsmDirectory,
    source: "job" | "admin",
    adminUserId: string | null,
  ): Promise<SyncReport> {
    const rule = readCriteriaRule(badgeClass.criteriaRule);
    const report: SyncReport = { classId: badgeClass.id, considered: 0, issued: 0, skipped: 0, failed: 0 };
    if (!rule) {
      await this.auditJob(badgeClass.id, adminUserId, source, false, report);
      return report;
    }
    const profiles = await this.prisma.osmProfile.findMany({
      where: { email: { not: null }, linkedAt: { not: null }, osmDeletedAt: null },
    });
    const now = new Date();
    for (const profile of profiles) {
      report.considered += 1;
      try {
        const user = await directory.userById(profile.osmId.toString());
        if (!user || !ruleMatches(user, rule, now)) {
          report.skipped += 1;
          continue;
        }
        const outcome = await this.issue(badgeClass.id, user, now, null);
        if (outcome === "issued") {
          report.issued += 1;
        } else {
          report.skipped += 1;
        }
      } catch (error) {
        if (error instanceof OsmAccountDeleted) {
          await this.markDeleted(error.osmId ?? profile.osmId.toString());
          report.skipped += 1;
          continue;
        }
        report.failed += 1;
      }
    }
    await this.auditJob(badgeClass.id, source === "job" ? null : adminUserId, source, report.failed === 0, report);
    return report;
  }

  private async auditJob(
    classId: string,
    adminUserId: string | null,
    source: "job" | "admin",
    ok: boolean,
    report: SyncReport,
  ): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        adminUserId,
        action: "osm_job_run",
        entityType: "badge_class",
        entityId: classId,
        metadata: { source, ok, considered: report.considered, issued: report.issued, skipped: report.skipped, failed: report.failed },
      },
    });
  }

  private async markDeleted(osmId: string | null): Promise<void> {
    if (!osmId || !/^\d+$/.test(osmId)) {
      return;
    }
    await this.prisma.osmProfile.updateMany({
      where: { osmId: BigInt(osmId), osmDeletedAt: null },
      data: { osmDeletedAt: new Date() },
    });
  }

  private async knownPreviousName(osmId: string, username: string): Promise<boolean> {
    const id = BigInt(osmId);
    const [profile, admin] = await Promise.all([
      this.prisma.osmProfile.findUnique({
        where: { osmId: id },
        select: { osmUsername: true, previousUsernames: true },
      }),
      this.prisma.adminUser.findUnique({ where: { osmId: id }, select: { osmUsername: true } }),
    ]);
    const names = [
      ...(profile ? [profile.osmUsername, ...profile.previousUsernames] : []),
      ...(admin ? [admin.osmUsername] : []),
    ];
    return names.some((name) => !namesDiffer(name, username));
  }

  private async issue(classId: string, user: OsmUserSnapshot, issuedAt: Date, evidenceUrl: string | null): Promise<"issued" | "exists"> {
    const existing = await this.prisma.osmProfile.findUnique({ where: { osmId: BigInt(user.id) } });
    const names = existing
      ? rememberedUsername(existing.osmUsername, existing.previousUsernames, user.displayName)
      : { osmUsername: user.displayName, previousUsernames: [] as string[] };
    const profile = await this.prisma.osmProfile.upsert({
      where: { osmId: BigInt(user.id) },
      create: {
        osmId: BigInt(user.id),
        osmUsername: names.osmUsername,
        previousUsernames: names.previousUsernames,
        osmUsernameUpdatedAt: new Date(),
      },
      update: {
        osmUsername: names.osmUsername,
        previousUsernames: names.previousUsernames,
        osmUsernameUpdatedAt: new Date(),
      },
    });
    const badge = await this.prisma.badgeAssertion.findFirst({
      where: { badgeClassId: classId, osmProfileId: profile.id, status: { not: "revoked" } },
    });
    if (badge) {
      return "exists";
    }
    const evidence = evidenceUrl || `https://www.openstreetmap.org/user/${encodeURIComponent(user.displayName)}`;
    try {
      await this.prisma.badgeAssertion.create({
        data: {
          badgeClassId: classId,
          osmProfileId: profile.id,
          recipientName: user.displayName,
          recipientSalt: randomBytes(16).toString("hex"),
          evidenceUrl: evidence,
          evidenceMetadata: {
            osmId: user.id,
            verifiedAt: issuedAt.toISOString(),
            changesets: user.changesets,
            traces: user.traces,
            accountCreated: user.accountCreated,
          },
          status: "issued",
          issuedAt,
          slug: createPermalinkSlug(),
        },
      });
      return "issued";
    } catch (error) {
      if (isUnique(error)) {
        return "exists";
      }
      throw error;
    }
  }
}

export type ClassInput = {
  code: string;
  name: string;
  description: string;
  criteriaNarrative: string;
  externalSource: "manual_import" | "osm_api" | "custom";
  criteriaRule: { metric: string; operator: ">="; value: number } | null;
  isActive?: boolean;
};

type PublicHit = { slug: string; name: string; status: string; issuedAt: string | null };

type ParsedRow = { line: number; username: string; osmId: string | null; earnedAt: Date | null; evidenceUrl: string | null; error: string | null };

export function parseAwardeeCsv(csv: string): ParsedRow[] {
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim().length > 0 && !line.trim().startsWith("#"));
  if (lines.length === 0) {
    throw new BadRequestException("El CSV está vacío.");
  }
  const headerLine = lines[0] ?? "";
  const separator = headerLine.includes(";") ? ";" : ",";
  const header = headerLine.split(separator).map((cell) => cell.trim().toLowerCase());
  const usernameAt = header.indexOf("osm_username");
  if (usernameAt < 0) {
    throw validationFailed([{ field: "file", message: "La primera fila tiene que incluir osm_username." }]);
  }
  const idAt = header.indexOf("osm_id");
  const earnedAt = header.indexOf("earned_at");
  const evidenceAt = header.indexOf("evidence_url");
  return lines.slice(1).map((line, index) => {
    const cells = line.split(separator).map((cell) => cell.trim());
    const username = cells[usernameAt] ?? "";
    if (!username) {
      return { line: index + 2, username: "", osmId: null, earnedAt: null, evidenceUrl: null, error: "Falta osm_username." };
    }
    const osmId = idAt >= 0 && cells[idAt] ? cells[idAt] : null;
    if (osmId && !/^\d+$/.test(osmId)) {
      return { line: index + 2, username, osmId, earnedAt: null, evidenceUrl: null, error: "osm_id tiene que ser un número." };
    }
    let earned: Date | null = null;
    if (earnedAt >= 0 && cells[earnedAt]) {
      const parsed = Date.parse(cells[earnedAt]);
      if (Number.isNaN(parsed)) {
        return { line: index + 2, username, osmId, earnedAt: null, evidenceUrl: null, error: "earned_at no es una fecha." };
      }
      earned = new Date(parsed);
    }
    const evidence = evidenceAt >= 0 && cells[evidenceAt] ? cells[evidenceAt] : null;
    if (evidence && !/^https:\/\//.test(evidence)) {
      return { line: index + 2, username, osmId, earnedAt: earned, evidenceUrl: null, error: "evidence_url tiene que empezar por https://." };
    }
    return { line: index + 2, username, osmId, earnedAt: earned, evidenceUrl: evidence, error: null };
  });
}

function classData(body: ClassInput): Prisma.BadgeClassCreateInput {
  const code = body.code.trim();
  if (!/^[a-z0-9][a-z0-9-]{1,98}$/.test(code)) {
    throw validationFailed([{ field: "code", message: "El código solo admite minúsculas, números y guion." }]);
  }
  if (body.criteriaRule && !METRICS.has(body.criteriaRule.metric)) {
    throw validationFailed([{ field: "criteriaRule", message: "Esa métrica no está en el catálogo." }]);
  }
  return {
    code,
    name: body.name.trim(),
    description: body.description.trim(),
    criteriaNarrative: body.criteriaNarrative.trim(),
    externalSource: body.externalSource,
    criteriaRule: body.criteriaRule ? (body.criteriaRule as Prisma.InputJsonValue) : Prisma.DbNull,
    isActive: body.isActive ?? true,
    type: "osm_activity",
  };
}

function toClass(row: {
  id: string;
  code: string;
  name: string;
  description: string;
  criteriaNarrative: string;
  criteriaRule: Prisma.JsonValue | null;
  externalSource: string;
  isActive: boolean;
}) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    criteriaNarrative: row.criteriaNarrative,
    criteriaRule: readCriteriaRule(row.criteriaRule),
    externalSource: row.externalSource,
    isActive: row.isActive,
  };
}

function renameNote(current: string, given: string): string | null {
  if (!namesDiffer(current, given)) {
    return null;
  }
  return `El usuario ahora se llama «${current}».`;
}

function isUnique(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}
