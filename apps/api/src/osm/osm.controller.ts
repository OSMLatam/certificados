import { Body, Controller, Get, Header, HttpCode, Inject, Injectable, NotFoundException, Param, Patch, Post, Query, Req, Res, StreamableFile, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { AdminGuard, type AdminRequest } from "../auth/admin.guard";
import { sessionCookie } from "../auth/cookies";
import { createOAuthState, verifyOAuthState } from "../auth/oauth-state";
import { OsmOAuthClient } from "../auth/osm-oauth.client";
import { SearchThrottleGuard } from "../certificates/search-throttle.guard";
import { ConfirmThrottleGuard } from "./confirm-throttle.guard";
import { chromeFromEnv } from "../certificates/public-chrome-env";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { validationFailed } from "../common/http";
import { csvBasename, extractCsvPart } from "../participants/multipart-file";
import { readLimitedStream } from "../templates/image-file";
import { OutboundMail } from "../mail/outbound-mail";
import { OsmApiClient } from "./osm-api";
import { OsmActivityService } from "./osm-activity.service";
import { MapperService } from "./mapper.service";
import { PrismaService } from "../prisma/prisma.service";
import { communityName } from "../privacy/contact-consent";
import { mePage, osmSearchPage } from "./public-pages";
import { assertTurnstile } from "./turnstile";
import { OsmLatGuard } from "./osm-lat.guard";
import { BadgesEnabledGuard } from "../badges/badges-enabled.guard";

const classBody = z.object({
  code: z.string().trim().min(2).max(100),
  name: z.string().trim().min(1).max(255),
  description: z.string().trim().min(1).max(2000),
  criteriaNarrative: z.string().trim().min(1).max(2000),
  externalSource: z.enum(["manual_import", "osm_api", "custom"]),
  criteriaRule: z
    .object({ metric: z.string().trim().min(1), operator: z.literal(">="), value: z.number().positive() })
    .nullable(),
  isActive: z.boolean().optional(),
});

const linkBody = z.object({
  email: z.string().trim().min(3).max(255),
  aceptaContacto: z.boolean().optional(),
  turnstileToken: z.string().optional(),
});
const confirmBody = z.object({ email: z.string().trim().min(3).max(255), code: z.string().trim().min(4).max(12) });
const consentBody = z.object({ accepted: z.boolean() });
const searchBody = z.object({
  osmId: z.string().trim().regex(/^\d+$/).optional(),
  osmUsername: z.string().trim().min(1).max(255).optional(),
  turnstileToken: z.string().optional(),
});

type RequestWithIp = AdminRequest & AsyncIterable<Uint8Array> & { ip?: string; headers: { cookie?: string; "content-type"?: string | string[] } };
type PublicRequest = { ip?: string; headers: { cookie?: string } };
type HttpReply = { setHeader(name: string, value: string): void; redirect(status: number, url: string): void };

@Controller("admin/osm-badges")
@UseGuards(OsmLatGuard, BadgesEnabledGuard, AdminGuard)
export class OsmBadgeAdminController {
  constructor(
    @Inject(OsmActivityService) private readonly activity: OsmActivityService,
    @Inject(OsmApiClient) private readonly osm: OsmApiClient,
  ) {}

  @Get()
  list() {
    return this.activity.listClasses();
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown) {
    return this.activity.createClass(parse(classBody, body));
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown) {
    return this.activity.updateClass(id, parse(classBody.partial(), body));
  }

  @Get("import/template")
  @Header("Content-Disposition", 'attachment; filename="awardees.csv"')
  template() {
    return new StreamableFile(Buffer.from(this.activity.templateCsv()), { type: "text/csv; charset=utf-8" });
  }

  @Post("import")
  @HttpCode(200)
  async importCsv(@Req() request: RequestWithIp, @Query("classId") classId: string) {
    if (!classId) {
      throw validationFailed([{ field: "classId", message: "Elige la insignia." }]);
    }
    const uploaded = await readLimitedStream(request, 2 * 1024 * 1024);
    if (!uploaded.ok) {
      throw validationFailed([{ field: "file", message: "El CSV supera 2 MB." }]);
    }
    const contentType = headerValue(request.headers["content-type"]);
    let filename = "awardees.csv";
    let bytes = uploaded.buffer;
    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const part = extractCsvPart(bytes, contentType);
      if (!part.ok) {
        throw validationFailed([{ field: "file", message: part.message }]);
      }
      filename = part.filename;
      bytes = part.bytes;
    }
    const basename = csvBasename(filename);
    if (!basename) {
      throw validationFailed([{ field: "file", message: "El nombre del archivo no es válido." }]);
    }
    return this.activity.importCsv(classId, bytes.toString("utf8"), basename, request.adminUser!.id, request.ip ?? null, this.osm);
  }

  @Post("sync/:id")
  @HttpCode(200)
  sync(@Req() request: RequestWithIp, @Param("id") id: string) {
    return this.activity.syncClass(id, this.osm, "admin", request.adminUser!.id);
  }
}

@Controller("public/badges")
@UseGuards(OsmLatGuard, BadgesEnabledGuard)
export class OsmPublicController {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(OsmActivityService) private readonly activity: OsmActivityService,
    @Inject(OsmApiClient) private readonly osm: OsmApiClient,
  ) {}

  @Post("osm")
  @HttpCode(200)
  @UseGuards(SearchThrottleGuard)
  async search(@Req() request: PublicRequest, @Body() body: unknown) {
    const parsed = parse(searchBody, body);
    await assertTurnstile(this.env, parsed.turnstileToken, request.ip ?? null);
    return this.activity.searchPublic(parsed, this.osm);
  }
}

@Controller("public/auth/osm")
@UseGuards(OsmLatGuard)
export class MapperAuthController {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(OsmOAuthClient) private readonly osm: OsmOAuthClient,
    @Inject(MapperService) private readonly mappers: MapperService,
  ) {}

  @Get("start")
  start(@Res() reply: HttpReply): void {
    if (this.env.INSTANCE !== "osm_lat" || !this.env.OSM_OAUTH_PUBLIC_REDIRECT_URI) {
      reply.redirect(302, `${this.env.PUBLIC_BASE_URL}/me?error=config`);
      return;
    }
    const state = createOAuthState(this.env.SESSION_SECRET);
    reply.redirect(302, this.osm.authorizeUrl(state, this.env.OSM_OAUTH_PUBLIC_REDIRECT_URI));
  }

  @Get("callback")
  async callback(@Query("code") code: string | undefined, @Query("state") state: string | undefined, @Res() reply: HttpReply): Promise<void> {
    if (!code || !state || !verifyOAuthState(this.env.SESSION_SECRET, state)) {
      reply.redirect(302, `${this.env.PUBLIC_BASE_URL}/me?error=state`);
      return;
    }
    try {
      const token = await this.mappers.loginWithCode(code);
      reply.setHeader(
        "Set-Cookie",
        sessionCookie(this.env.MAPPER_SESSION_COOKIE_NAME, token, 14 * 24 * 60 * 60, this.env.NODE_ENV === "production"),
      );
      reply.redirect(302, `${this.env.PUBLIC_BASE_URL}/me`);
    } catch {
      reply.redirect(302, `${this.env.PUBLIC_BASE_URL}/me?error=osm`);
    }
  }
}

@Controller("public/me")
@UseGuards(OsmLatGuard)
export class MeController {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(MapperService) private readonly mappers: MapperService,
    @Inject(OutboundMail) private readonly mail: OutboundMail,
  ) {}

  @Get()
  me(@Req() request: PublicRequest) {
    return this.mappers.me(request.headers.cookie);
  }

  @Post("link-email")
  @HttpCode(200)
  async requestCode(@Req() request: PublicRequest, @Body() body: unknown) {
    const parsed = parse(linkBody, body);
    await assertTurnstile(this.env, parsed.turnstileToken, request.ip ?? null);
    await this.mappers.requestCode(request.headers.cookie, parsed.email, this.mail, request.ip ?? null, parsed.aceptaContacto === true);
    return { ok: true };
  }

  @Post("link-email/confirm")
  @HttpCode(200)
  @UseGuards(ConfirmThrottleGuard)
  async confirm(@Req() request: PublicRequest, @Body() body: unknown) {
    const parsed = parse(confirmBody, body);
    await this.mappers.confirmCode(request.headers.cookie, parsed.email, parsed.code, request.ip ?? null);
    return { ok: true };
  }

  @Post("logout")
  @HttpCode(200)
  async logout(@Req() request: PublicRequest, @Res({ passthrough: true }) reply: HttpReply) {
    await this.mappers.logout(request.headers.cookie);
    reply.setHeader(
      "Set-Cookie",
      sessionCookie(this.env.MAPPER_SESSION_COOKIE_NAME, "", 0, this.env.NODE_ENV === "production"),
    );
    return { ok: true };
  }

  @Post("contact-consent")
  @HttpCode(200)
  consent(@Req() request: PublicRequest, @Body() body: unknown) {
    const parsed = parse(consentBody, body);
    return this.mappers.setContactConsent(request.headers.cookie, parsed.accepted, request.ip ?? null);
  }
}

@Injectable()
export class PrismaLookup {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async username(osmId: string): Promise<string | null> {
    if (!/^\d+$/.test(osmId)) {
      return null;
    }
    const profile = await this.prisma.osmProfile.findUnique({ where: { osmId: BigInt(osmId) } });
    return profile?.osmUsername ?? null;
  }
}

@Controller()
@UseGuards(OsmLatGuard)
export class OsmPageController {
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaLookup) private readonly lookup: PrismaLookup,
  ) {}

  @Get("me")
  @Header("Content-Type", "text/html; charset=utf-8")
  me(): string {
    return mePage(chromeFromEnv(this.env), this.env.TURNSTILE_SITE_KEY, communityName(this.env));
  }

  @Get("osm")
  @Header("Content-Type", "text/html; charset=utf-8")
  osm(): string {
    return osmSearchPage(chromeFromEnv(this.env), this.env.TURNSTILE_SITE_KEY);
  }

  @Get("osm/users/:id")
  async user(@Param("id") id: string, @Res() reply: HttpReply): Promise<void> {
    const username = await this.lookup.username(id);
    if (!username) {
      throw new NotFoundException("No hay un perfil con ese osm_id.");
    }
    reply.redirect(302, `https://www.openstreetmap.org/user/${encodeURIComponent(username)}`);
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw validationFailed(parsed.error.issues.map((issue) => ({ field: issue.path.join(".") || "body", message: issue.message })));
  }
  return parsed.data;
}

function headerValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}
