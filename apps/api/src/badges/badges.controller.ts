import { Body, Controller, Delete, Get, Header, HttpCode, Inject, NotFoundException, Param, Post, Req, Res, StreamableFile, UseGuards } from "@nestjs/common";
import { isPermalinkSlug } from "@certificados/shared";
import { z } from "zod";
import { AdminGuard, type AdminRequest } from "../auth/admin.guard";
import { AdminRoleGuard } from "../audit/admin-role.guard";
import { PermalinkThrottleGuard } from "../certificates/permalink-throttle.guard";
import { badgePage } from "./badge-page";
import { chromeFromEnv } from "../certificates/public-chrome-env";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { validationFailed } from "../common/http";
import { PrismaService } from "../prisma/prisma.service";
import { badgeUploadBytes, MAX_BADGE_IMAGE_BYTES } from "./badge-image";
import { BadgeImageService, type BadgeImageScope } from "./badge-images.service";
import { instanceBadgeSvg, instanceSharePng } from "./instance-badge-files";
import { readLimitedStream } from "../templates/image-file";
import { revokeBadgeOnly } from "./badge-sync";
import { assertionJson, classJson, issuerJson, publicBadge, revocationsJson, verifyBadge, verifyCertificate } from "./badge-documents";
import { BadgesEnabledGuard } from "./badges-enabled.guard";

type RequestWithIp = AdminRequest & { ip?: string };

const revokeBody = z.object({ revokeReason: z.string().trim().max(500).optional() });

function stripJson(id: string): string {
  return id.endsWith(".json") ? id.slice(0, -5) : id;
}

@Controller("badges")
@UseGuards(BadgesEnabledGuard)
export class BadgeDocumentController {
  private readonly defaultSvg: string;
  private readonly sharePng: Buffer;

  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BadgeImageService) private readonly images: BadgeImageService,
  ) {
    this.defaultSvg = instanceBadgeSvg(this.env.INSTANCE);
    this.sharePng = instanceSharePng(this.env.INSTANCE);
  }

  @Get("default.svg")
  @Header("Content-Type", "image/svg+xml; charset=utf-8")
  @Header("Cache-Control", "public, max-age=86400")
  @Header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
  @Header("X-Content-Type-Options", "nosniff")
  defaultImage(): string {
    return this.defaultSvg;
  }

  @Get("share.png")
  @Header("Content-Type", "image/png")
  @Header("Cache-Control", "public, max-age=86400")
  shareImage(): StreamableFile {
    return new StreamableFile(this.sharePng);
  }

  @Get("images/:name")
  async storedImage(@Param("name") name: string, @Res({ passthrough: true }) response: { setHeader(name: string, value: string): void }) {
    const file = await this.images.readPublic(name);
    if (!file) {
      throw new NotFoundException();
    }
    for (const [key, value] of Object.entries(file.headers)) {
      response.setHeader(key, value);
    }
    return new StreamableFile(file.body, { type: file.headers["Content-Type"], length: file.body.length });
  }

  @Get("issuer.json")
  @Header("Content-Type", "application/ld+json; charset=utf-8")
  issuer() {
    return issuerJson(this.prisma, this.env.PUBLIC_BASE_URL, this.env.SITE_NAME, this.env.PRIVACY_CONTACT_EMAIL, this.env.SITE_LOGO_URL);
  }

  @Get("revocations.json")
  @Header("Content-Type", "application/ld+json; charset=utf-8")
  revocations() {
    return revocationsJson(this.prisma, this.env.PUBLIC_BASE_URL);
  }

  @Get("classes/:id")
  @Header("Content-Type", "application/ld+json; charset=utf-8")
  async badgeClass(@Param("id") id: string) {
    const document = await classJson(this.prisma, this.env.PUBLIC_BASE_URL, stripJson(id), this.env.SITE_LOGO_URL);
    if (!document) {
      throw new NotFoundException();
    }
    return document;
  }

  @Get("assertions/:uuid")
  @Header("Content-Type", "application/ld+json; charset=utf-8")
  async assertion(@Param("uuid") uuid: string) {
    const document = await assertionJson(this.prisma, this.env.PUBLIC_BASE_URL, stripJson(uuid));
    if (!document) {
      throw new NotFoundException();
    }
    return document;
  }
}

@Controller("b")
@UseGuards(PermalinkThrottleGuard, BadgesEnabledGuard)
export class BadgePageController {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  @Get(":slug")
  @Header("Content-Type", "text/html; charset=utf-8")
  @Header("X-Robots-Tag", "noai, noimageai")
  async page(@Param("slug") slug: string): Promise<string> {
    if (!isPermalinkSlug(slug)) {
      throw new NotFoundException();
    }
    const badge = await publicBadge(this.prisma, this.env.PUBLIC_BASE_URL, slug, this.env.SITE_NAME, this.env.SITE_LOGO_URL);
    if (!badge) {
      throw new NotFoundException();
    }
    const assertion = await this.prisma.badgeAssertion.findUnique({ where: { slug } });
    const document = assertion ? await assertionJson(this.prisma, this.env.PUBLIC_BASE_URL, assertion.uuid) : null;
    const base = this.env.PUBLIC_BASE_URL.replace(/\/$/, "");
    return badgePage(slug, chromeFromEnv(this.env), this.env.PRIVACY_CONTACT_EMAIL, `${base}/b/${slug}`, document);
  }
}

@Controller("public/badges")
@UseGuards(PermalinkThrottleGuard, BadgesEnabledGuard)
export class PublicBadgeController {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  @Get(":slug")
  async show(@Param("slug") slug: string) {
    if (!isPermalinkSlug(slug)) {
      throw new NotFoundException();
    }
    const badge = await publicBadge(this.prisma, this.env.PUBLIC_BASE_URL, slug, this.env.SITE_NAME, this.env.SITE_LOGO_URL);
    if (!badge) {
      throw new NotFoundException();
    }
    return badge;
  }
}

@Controller("verify")
@UseGuards(PermalinkThrottleGuard)
export class VerifyController {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  @Get("c/:slug")
  async certificate(@Param("slug") slug: string) {
    const result = await verifyCertificate(this.prisma, this.env.PUBLIC_BASE_URL, slug);
    if (!result) {
      throw new NotFoundException();
    }
    return result;
  }

  @Get("b/:slug")
  @UseGuards(BadgesEnabledGuard)
  async badge(@Param("slug") slug: string) {
    const result = await verifyBadge(this.prisma, this.env.PUBLIC_BASE_URL, slug);
    if (!result) {
      throw new NotFoundException();
    }
    return result;
  }
}

@Controller("admin/badges")
@UseGuards(BadgesEnabledGuard, AdminGuard, AdminRoleGuard)
export class BadgeAdminController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Post(":id/revoke")
  async revoke(@Req() request: RequestWithIp, @Param("id") id: string, @Body() body: unknown) {
    const parsed = revokeBody.safeParse(body ?? {});
    if (!parsed.success) {
      throw validationFailed(parsed.error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })));
    }
    const reason = parsed.data.revokeReason ?? "";
    const revoked = await revokeBadgeOnly(this.prisma, id, reason, new Date());
    if (!revoked) {
      throw new NotFoundException();
    }
    await this.prisma.auditLog.create({
      data: {
        adminUserId: request.adminUser!.id,
        action: "badge_revoke",
        entityType: "badge_assertion",
        entityId: id,
        ipAddress: request.ip ?? null,
        metadata: reason ? { revoke_reason: reason } : {},
      },
    });
    return { id, status: "revoked" as const };
  }
}

@Controller("admin")
@UseGuards(BadgesEnabledGuard, AdminGuard)
export class BadgeImageController {
  constructor(@Inject(BadgeImageService) private readonly images: BadgeImageService) {}

  @Get("badge-image")
  @UseGuards(AdminRoleGuard)
  instance() {
    return this.images.instance();
  }

  @Post("badge-image")
  @UseGuards(AdminRoleGuard)
  uploadInstance(@Req() request: UploadRequest) {
    return this.upload(request, "instance", null);
  }

  @Delete("badge-image")
  @UseGuards(AdminRoleGuard)
  clearInstance(@Req() request: UploadRequest) {
    return this.images.clear("instance", null, request.adminUser!.id, request.ip ?? null);
  }

  @Get("events/:id/badge-image")
  event(@Param("id") id: string) {
    return this.images.event(id);
  }

  @Post("events/:id/badge-image")
  uploadEvent(@Req() request: UploadRequest, @Param("id") id: string) {
    return this.upload(request, "event", id);
  }

  @Delete("events/:id/badge-image")
  clearEvent(@Req() request: UploadRequest, @Param("id") id: string) {
    return this.images.clear("event", id, request.adminUser!.id, request.ip ?? null);
  }

  @Get("badge-classes/:id/image")
  badgeClass(@Param("id") id: string) {
    return this.images.badgeClass(id);
  }

  @Post("badge-classes/:id/image")
  uploadClass(@Req() request: UploadRequest, @Param("id") id: string) {
    return this.upload(request, "class", id);
  }

  @Delete("badge-classes/:id/image")
  @HttpCode(200)
  clearClass(@Req() request: UploadRequest, @Param("id") id: string) {
    return this.images.clear("class", id, request.adminUser!.id, request.ip ?? null);
  }

  private async upload(request: UploadRequest, scope: BadgeImageScope, targetId: string | null) {
    const body = await readLimitedStream(request, MAX_BADGE_IMAGE_BYTES);
    if (!body.ok) {
      throw validationFailed([{ field: "file", message: "La imagen supera 1 MB." }]);
    }
    const header = request.headers["content-type"];
    const file = badgeUploadBytes(Array.isArray(header) ? header[0] : header, body.buffer);
    if (!file.ok) {
      throw validationFailed([{ field: "file", message: file.message }]);
    }
    return this.images.set(scope, targetId, file.buffer, request.adminUser!.id, request.ip ?? null);
  }
}

type UploadRequest = AdminRequest &
  AsyncIterable<Uint8Array> & { ip?: string; headers: { "content-type"?: string | string[] } };
