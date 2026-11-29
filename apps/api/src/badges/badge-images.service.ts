import { createHash } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { validationFailed } from "../common/http";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import {
  badgeImageHeaders,
  badgeImageName,
  badgeImageStorageKey,
  inspectBadgeImage,
  isBadgeImageKey,
  resolveBadgeImage,
  type BadgeImageSource,
} from "./badge-image";

export type BadgeImageScope = "instance" | "event" | "class";

export type BadgeImageView = {
  scope: BadgeImageScope;
  hasOwnImage: boolean;
  imageUrl: string;
  source: BadgeImageSource;
};

const SCOPE_LABEL: Record<BadgeImageScope, string> = {
  instance: "instancia",
  event: "evento",
  class: "clase",
};

@Injectable()
export class BadgeImageService {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StorageService) private readonly storage: StorageService,
  ) {}

  instance(): Promise<BadgeImageView> {
    return this.view("instance", null);
  }

  event(eventId: string): Promise<BadgeImageView> {
    return this.view("event", eventId);
  }

  badgeClass(classId: string): Promise<BadgeImageView> {
    return this.view("class", classId);
  }

  async set(scope: BadgeImageScope, targetId: string | null, bytes: Buffer, actorId: string, ipAddress: string | null): Promise<BadgeImageView> {
    const inspected = inspectBadgeImage(bytes);
    if (!inspected.ok) {
      throw validationFailed([{ field: "file", message: inspected.message }]);
    }
    const entityId = await this.entityId(scope, targetId);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const key = badgeImageStorageKey(sha256, inspected.file.extension);
    await this.storage.put(key, bytes, inspected.file.mimeType);
    const previous = await this.writeKey(scope, entityId, key);
    if (previous && previous !== key) {
      await this.release(previous);
    }
    await this.invalidate(scope, entityId);
    await this.audit(actorId, "badge_image_set", scope, entityId, ipAddress, key);
    return this.view(scope, entityId);
  }

  async clear(scope: BadgeImageScope, targetId: string | null, actorId: string, ipAddress: string | null): Promise<BadgeImageView> {
    const entityId = await this.entityId(scope, targetId);
    const previous = await this.writeKey(scope, entityId, null);
    if (previous) {
      await this.release(previous);
      await this.invalidate(scope, entityId);
      await this.audit(actorId, "badge_image_clear", scope, entityId, ipAddress, null);
    }
    return this.view(scope, entityId);
  }

  async readPublic(name: string): Promise<{ body: Buffer; headers: Record<string, string> } | null> {
    const extension = name.endsWith(".svg") ? "svg" : name.endsWith(".png") ? "png" : null;
    const hash = extension ? name.slice(0, -(extension.length + 1)) : "";
    if (!extension || badgeImageName(hash, extension) !== name) {
      return null;
    }
    try {
      const body = await this.storage.get(`badge-images/${name}`);
      return { body, headers: badgeImageHeaders(extension) };
    } catch {
      return null;
    }
  }

  private async view(scope: BadgeImageScope, targetId: string | null): Promise<BadgeImageView> {
    const keys = await this.keys(scope, targetId);
    const resolved = resolveBadgeImage({
      baseUrl: this.env.PUBLIC_BASE_URL,
      siteLogoUrl: this.env.SITE_LOGO_URL,
      classKey: keys.classKey,
      eventKey: keys.eventKey,
      issuerKey: keys.issuerKey,
    });
    return { scope, hasOwnImage: keys.own, imageUrl: resolved.url, source: resolved.source };
  }

  private async keys(scope: BadgeImageScope, targetId: string | null): Promise<{
    own: boolean;
    classKey: string | null;
    eventKey: string | null;
    issuerKey: string | null;
  }> {
    const issuer = await this.prisma.badgeIssuer.findFirst({ select: { imageStorageKey: true } });
    const issuerKey = issuer?.imageStorageKey ?? null;
    if (scope === "instance") {
      return { own: isBadgeImageKey(issuerKey), classKey: null, eventKey: null, issuerKey };
    }
    if (scope === "event") {
      const event = await this.visibleEvent(targetId ?? "");
      return { own: isBadgeImageKey(event.badgeImageStorageKey), classKey: null, eventKey: event.badgeImageStorageKey, issuerKey };
    }
    const badgeClass = await this.prisma.badgeClass.findUnique({
      where: { id: targetId ?? "" },
      include: { event: { select: { badgeImageStorageKey: true } } },
    });
    if (!badgeClass) {
      throw new NotFoundException();
    }
    return {
      own: isBadgeImageKey(badgeClass.imageStorageKey),
      classKey: badgeClass.imageStorageKey,
      eventKey: badgeClass.event?.badgeImageStorageKey ?? null,
      issuerKey,
    };
  }

  private async entityId(scope: BadgeImageScope, targetId: string | null): Promise<string> {
    if (scope === "instance") {
      return (await this.issuerRow()).id;
    }
    if (scope === "event") {
      return (await this.visibleEvent(targetId ?? "")).id;
    }
    const badgeClass = await this.prisma.badgeClass.findUnique({ where: { id: targetId ?? "" }, select: { id: true } });
    if (!badgeClass) {
      throw new NotFoundException();
    }
    return badgeClass.id;
  }

  private async writeKey(scope: BadgeImageScope, entityId: string, key: string | null): Promise<string | null> {
    if (scope === "instance") {
      const current = await this.prisma.badgeIssuer.findUniqueOrThrow({ where: { id: entityId }, select: { imageStorageKey: true } });
      await this.prisma.badgeIssuer.update({ where: { id: entityId }, data: { imageStorageKey: key } });
      return current.imageStorageKey;
    }
    if (scope === "event") {
      const current = await this.prisma.event.findUniqueOrThrow({ where: { id: entityId }, select: { badgeImageStorageKey: true } });
      await this.prisma.event.update({ where: { id: entityId }, data: { badgeImageStorageKey: key } });
      return current.badgeImageStorageKey;
    }
    const current = await this.prisma.badgeClass.findUniqueOrThrow({ where: { id: entityId }, select: { imageStorageKey: true } });
    await this.prisma.badgeClass.update({ where: { id: entityId }, data: { imageStorageKey: key } });
    return current.imageStorageKey;
  }

  private async invalidate(scope: BadgeImageScope, entityId: string): Promise<void> {
    const classIds = await this.affectedClassIds(scope, entityId);
    if (classIds.length === 0) {
      return;
    }
    await this.prisma.badgeAssertion.updateMany({
      where: { badgeClassId: { in: classIds } },
      data: { assertionJson: Prisma.DbNull },
    });
  }

  private async affectedClassIds(scope: BadgeImageScope, entityId: string): Promise<string[]> {
    if (scope === "class") {
      return [entityId];
    }
    if (scope === "event") {
      const rows = await this.prisma.badgeClass.findMany({
        where: { eventId: entityId, imageStorageKey: null },
        select: { id: true },
      });
      return rows.map((row) => row.id);
    }
    const rows = await this.prisma.badgeClass.findMany({
      where: { imageStorageKey: null },
      select: { id: true, event: { select: { badgeImageStorageKey: true } } },
    });
    return rows.filter((row) => !isBadgeImageKey(row.event?.badgeImageStorageKey)).map((row) => row.id);
  }

  private async release(key: string): Promise<void> {
    const [issuers, events, classes] = await Promise.all([
      this.prisma.badgeIssuer.count({ where: { imageStorageKey: key } }),
      this.prisma.event.count({ where: { badgeImageStorageKey: key } }),
      this.prisma.badgeClass.count({ where: { imageStorageKey: key } }),
    ]);
    if (issuers + events + classes === 0) {
      await this.storage.delete(key);
    }
  }

  private async audit(
    actorId: string,
    action: "badge_image_set" | "badge_image_clear",
    scope: BadgeImageScope,
    entityId: string,
    ipAddress: string | null,
    storageKey: string | null,
  ): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        adminUserId: actorId,
        action,
        entityType: scope === "instance" ? "badge_issuer" : scope === "event" ? "event" : "badge_class",
        entityId,
        ipAddress,
        metadata: { scope: SCOPE_LABEL[scope], ...(storageKey ? { storageKey } : {}) },
      },
    });
  }

  private async issuerRow() {
    const existing = await this.prisma.badgeIssuer.findFirst();
    if (existing) {
      return existing;
    }
    return this.prisma.badgeIssuer.create({
      data: {
        name: this.env.SITE_NAME,
        url: this.env.PUBLIC_BASE_URL,
        email: this.env.PRIVACY_CONTACT_EMAIL,
        description: `Insignias de ${this.env.SITE_NAME}.`,
      },
    });
  }

  private async visibleEvent(id: string) {
    const event = await this.prisma.event.findFirst({ where: { id, deletedAt: null } });
    if (!event) {
      throw new NotFoundException();
    }
    return event;
  }
}
