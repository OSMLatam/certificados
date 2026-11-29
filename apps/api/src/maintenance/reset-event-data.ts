// One-shot operator command. This is not a Prisma migration: migrations run on every instance, including AC3.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Prisma, PrismaClient } from "@prisma/client";
import { loadEnv } from "../config/env";

const CONFIRM = "BORRAR-DATOS-DE-EVENTOS";

export type RowCounts = {
  events: number;
  venues: number;
  participants: number;
  certificates: number;
  templates: number;
  storedFiles: number;
  badgeAssertions: number;
  badgeClasses: number;
  permalinkAccessLogs: number;
  auditLogs: number;
};

export type KeptUsers = { role: string; count: number };

export type ResetReport = {
  mode: "refused" | "dry-run" | "deleted";
  message: string;
  counts: RowCounts | null;
  deletedObjects: number;
  failedObjects: string[];
  users: KeptUsers[];
  dumpFile: string | null;
  keyFile: string | null;
};

type Db = PrismaClient | Prisma.TransactionClient;

export type ResetDeps = {
  dump?: (databaseUrl: string, file: string) => Promise<void>;
  now?: () => Date;
  deleteObject?: (key: string) => Promise<void>;
  log?: (line: string) => void;
};

/** Flags after `--`. A different confirm text does not arm the delete. */
export function parseResetArgs(argv: string[]): { instance: string | null; confirm: boolean; backupDir: string | null } {
  let instance: string | null = null;
  let confirm = false;
  let backupDir: string | null = null;
  for (const arg of argv) {
    if (arg.startsWith("--instance=")) {
      instance = arg.slice("--instance=".length).trim();
    } else if (arg === `--confirm=${CONFIRM}`) {
      confirm = true;
    } else if (arg.startsWith("--backup-dir=")) {
      backupDir = arg.slice("--backup-dir=".length).trim();
    }
  }
  return { instance, confirm, backupDir };
}

export async function dumpDatabase(databaseUrl: string, file: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await new Promise<void>((resolve, reject) => {
    const child = spawn("pg_dump", ["--format=custom", "--no-owner", "--file", file, "--dbname", databaseUrl], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    const errors: Buffer[] = [];
    child.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(error.code === "ENOENT" ? new Error("No está pg_dump (hace falta postgresql-client 16).") : error);
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const detail = Buffer.concat(errors).toString("utf8").replaceAll(databaseUrl, "[redactado]").trim();
      reject(new Error(`pg_dump terminó con código ${code}${detail ? `: ${detail}` : ""}.`));
    });
  });
}

export async function runReset(input: {
  envInstance: "osm_lat" | "ac3";
  requestedInstance: string | null;
  confirm: boolean;
  backupDir: string | null;
  databaseUrl: string;
  prisma: PrismaClient;
  deps?: ResetDeps;
}): Promise<ResetReport> {
  const log = input.deps?.log ?? ((line: string) => process.stdout.write(`${line}\n`));
  if (input.requestedInstance !== null && input.requestedInstance !== input.envInstance) {
    const message = `La instancia pedida (${input.requestedInstance}) no es la de este proceso (${input.envInstance}). No se hizo nada.`;
    log(message);
    return { mode: "refused", message, counts: null, deletedObjects: 0, failedObjects: [], users: [], dumpFile: null, keyFile: null };
  }
  const counts = await countRows(input.prisma);
  const users = await keptUsers(input.prisma);
  if (!input.confirm || input.requestedInstance === null) {
    log("Ensayo. No se borró nada.");
    log(formatCounts(counts));
    log(formatUsers(users));
    return { mode: "dry-run", message: "Ensayo. No se borró nada.", counts, deletedObjects: 0, failedObjects: [], users, dumpFile: null, keyFile: null };
  }
  if (!input.backupDir) {
    throw new Error("Falta --backup-dir (o BACKUP_DIR). No se borró nada.");
  }
  const stamp = (input.deps?.now ?? (() => new Date()))().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const base = path.join(input.backupDir, `certificados-${input.envInstance}-${stamp}`);
  const dumpFile = `${base}.dump`;
  const keyFile = `${base}-minio-keys.txt`;
  const dump = input.deps?.dump ?? dumpDatabase;
  await dump(input.databaseUrl, dumpFile);
  await chmod(dumpFile, 0o644);
  const keys = await storageKeys(input.prisma);
  await mkdir(input.backupDir, { recursive: true });
  await writeFile(keyFile, keys.length > 0 ? `${keys.join("\n")}\n` : "");
  await chmod(keyFile, 0o644);
  const removed = await input.prisma.$transaction((tx) => deleteRows(tx, input.envInstance));
  const deleted = await deleteObjects(keys, input.deps?.deleteObject, log);
  log(`Respaldo: ${dumpFile}`);
  log(`Claves: ${keyFile}`);
  log("Filas borradas:");
  log(formatCounts(removed));
  log(`Objetos borrados: ${deleted.deleted}`);
  log(`Objetos que no se pudieron borrar: ${deleted.failed.length}`);
  log(formatUsers(users));
  return {
    mode: "deleted",
    message: "Datos de eventos borrados.",
    counts: removed,
    deletedObjects: deleted.deleted,
    failedObjects: deleted.failed,
    users,
    dumpFile,
    keyFile,
  };
}

async function countRows(db: Db): Promise<RowCounts> {
  const [events, venues, participants, certificates, templates, storedFiles, badgeAssertions, badgeClasses, permalinkAccessLogs, auditLogs] =
    await Promise.all([
      db.event.count(),
      db.venue.count(),
      db.participant.count(),
      db.certificate.count(),
      db.certificateTemplate.count(),
      db.storedFile.count(),
      db.badgeAssertion.count({ where: eventAssertions }),
      db.badgeClass.count({ where: { type: "event_role" } }),
      db.permalinkAccessLog.count(),
      db.auditLog.count(),
    ]);
  return { events, venues, participants, certificates, templates, storedFiles, badgeAssertions, badgeClasses, permalinkAccessLogs, auditLogs };
}

const eventAssertions: Prisma.BadgeAssertionWhereInput = {
  OR: [{ certificateId: { not: null } }, { badgeClass: { type: "event_role" } }],
};

async function storageKeys(db: Db): Promise<string[]> {
  const [files, events, classes, issuers, signers] = await Promise.all([
    db.storedFile.findMany({ select: { storageKey: true } }),
    db.event.findMany({ select: { badgeImageStorageKey: true } }),
    db.badgeClass.findMany({ where: { type: "event_role" }, select: { imageStorageKey: true } }),
    db.badgeIssuer.findMany({ select: { imageStorageKey: true } }),
    db.instanceLegalSigner.findMany({ select: { signatureStorageKey: true } }),
  ]);
  const keep = new Set(
    [...issuers.map((row) => row.imageStorageKey), ...signers.map((row) => row.signatureStorageKey)].filter(
      (key): key is string => Boolean(key),
    ),
  );
  const keys = [...files.map((row) => row.storageKey), ...events.map((row) => row.badgeImageStorageKey), ...classes.map((row) => row.imageStorageKey)].flatMap(
    (key) => (key && !keep.has(key) ? [key] : []),
  );
  return [...new Set(keys)].sort();
}

async function deleteRows(tx: Prisma.TransactionClient, instance: "osm_lat" | "ac3"): Promise<RowCounts> {
  await tx.event.updateMany({ data: { defaultTemplateId: null } });
  const permalinkAccessLogs = await tx.permalinkAccessLog.deleteMany({});
  const badgeAssertions = await tx.badgeAssertion.deleteMany({ where: eventAssertions });
  const certificates = await tx.certificate.deleteMany({});
  const participants = await tx.participant.deleteMany({});
  const venues = await tx.venue.deleteMany({});
  const templates = await tx.certificateTemplate.deleteMany({});
  const badgeClasses = await tx.badgeClass.deleteMany({ where: { type: "event_role" } });
  const events = await tx.event.deleteMany({});
  const storedFiles = await tx.storedFile.deleteMany({});
  const auditLogs = await tx.auditLog.deleteMany({});
  if (instance === "ac3") {
    await tx.instanceLegal.updateMany({ data: { lastFolio: 0 } });
  }
  const removed: RowCounts = {
    events: events.count,
    venues: venues.count,
    participants: participants.count,
    certificates: certificates.count,
    templates: templates.count,
    storedFiles: storedFiles.count,
    badgeAssertions: badgeAssertions.count,
    badgeClasses: badgeClasses.count,
    permalinkAccessLogs: permalinkAccessLogs.count,
    auditLogs: auditLogs.count,
  };
  await tx.auditLog.create({
    data: {
      action: "data_reset",
      entityType: "instance",
      entityId: randomUUID(),
      metadata: { ...removed, instance } as Prisma.InputJsonValue,
    },
  });
  return removed;
}

async function deleteObjects(
  keys: string[],
  deleteObject: ((key: string) => Promise<void>) | undefined,
  log: (line: string) => void,
): Promise<{ deleted: number; failed: string[] }> {
  if (!deleteObject || keys.length === 0) {
    return { deleted: 0, failed: [] };
  }
  let deleted = 0;
  const failed: string[] = [];
  for (const key of keys) {
    try {
      await deleteObject(key);
      deleted += 1;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "error";
      failed.push(key);
      log(`No se pudo borrar ${key}: ${reason}`);
    }
  }
  return { deleted, failed };
}

async function keptUsers(db: Db): Promise<KeptUsers[]> {
  const rows = await db.adminUser.groupBy({ by: ["role"], _count: { _all: true } });
  return rows
    .map((row) => ({ role: row.role ?? "sin rol", count: row._count._all }))
    .sort((left, right) => left.role.localeCompare(right.role));
}

function formatCounts(counts: RowCounts): string {
  return [
    `events: ${counts.events}`,
    `venues: ${counts.venues}`,
    `participants: ${counts.participants}`,
    `certificates: ${counts.certificates}`,
    `templates: ${counts.templates}`,
    `stored_files: ${counts.storedFiles}`,
    `badge_assertions: ${counts.badgeAssertions}`,
    `badge_classes: ${counts.badgeClasses}`,
    `permalink_access_log: ${counts.permalinkAccessLogs}`,
    `audit_log: ${counts.auditLogs}`,
  ].join("\n");
}

function formatUsers(users: KeptUsers[]): string {
  const total = users.reduce((sum, row) => sum + row.count, 0);
  const detail = users.map((row) => `${row.role} ${row.count}`).join(", ");
  return `Usuarios conservados: ${total}${detail ? ` (${detail})` : ""}`;
}

async function main(): Promise<void> {
  const env = loadEnv();
  const args = parseResetArgs(process.argv.slice(2));
  const backupDir = args.backupDir || process.env.BACKUP_DIR?.trim() || null;
  const { StorageService } = await import("../storage/storage.service");
  const storage = new StorageService(env);
  const prisma = new PrismaClient();
  try {
    const report = await runReset({
      envInstance: env.INSTANCE,
      requestedInstance: args.instance,
      confirm: args.confirm,
      backupDir,
      databaseUrl: env.DATABASE_URL,
      prisma,
      deps: { deleteObject: (key) => storage.delete(key) },
    });
    if (report.mode === "refused") {
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (isDirectRun()) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "No se pudo borrar.";
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return entry.endsWith("reset-event-data.ts") || entry.endsWith("reset-event-data.js");
}
