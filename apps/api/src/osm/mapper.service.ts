import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { ConflictException, HttpException, Inject, Injectable, Logger, NotFoundException, Optional, UnauthorizedException } from "@nestjs/common";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { validationFailed } from "../common/http";
import { brandColors } from "../certificates/brand";
import { isEmailAddress, smtpReady } from "../mail/mail-address";
import { describeMailFailure } from "../mail/mail-failure";
import { PrismaService } from "../prisma/prisma.service";
import { readCookie } from "../auth/cookies";
import { OsmOAuthClient } from "../auth/osm-oauth.client";
import type { MailSender } from "../mail/outbound-mail";
import { linkCodeLogoPath, linkCodeMail } from "./link-code-mail";
import { rememberedUsername } from "./osm-username";
import { ContactConsentService, type ContactView } from "../privacy/contact-consent.service";

const CODE_TTL_MS = 20 * 60 * 1000;
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const CODE_LIMIT = 5;
const MAX_FAILED_ATTEMPTS = 5;

export type MapperView = {
  osmId: string;
  osmUsername: string;
  linked: boolean;
  email: string | null;
  certificates: { slug: string; eventName: string; roleCode: string; status: string; badgeSlug: string | null }[];
  badges: { slug: string; name: string; status: string }[];
  contact: ContactView | null;
};

@Injectable()
export class MapperService {
  private readonly logger = new Logger(MapperService.name);
  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(OsmOAuthClient) private readonly osm: OsmOAuthClient,
    @Optional() @Inject(ContactConsentService) private readonly consents?: ContactConsentService,
  ) {}

  requireOsm(): void {
    if (this.env.INSTANCE !== "osm_lat") {
      throw new NotFoundException("Esta instancia no vincula cuentas de OpenStreetMap.");
    }
  }

  async loginWithCode(code: string): Promise<string> {
    this.requireOsm();
    if (!this.env.OSM_OAUTH_PUBLIC_REDIRECT_URI) {
      throw new NotFoundException("El acceso público con OpenStreetMap no está configurado.");
    }
    const accessToken = await this.osm.exchangeCode(code, this.env.OSM_OAUTH_PUBLIC_REDIRECT_URI);
    const identity = await this.osm.fetchIdentity(accessToken);
    const existing = await this.prisma.osmProfile.findUnique({ where: { osmId: BigInt(identity.osmId) } });
    const names = existing
      ? rememberedUsername(existing.osmUsername, existing.previousUsernames, identity.displayName)
      : { osmUsername: identity.displayName, previousUsernames: [] as string[] };
    const profile = await this.prisma.osmProfile.upsert({
      where: { osmId: BigInt(identity.osmId) },
      create: {
        osmId: BigInt(identity.osmId),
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
    const token = randomBytes(32).toString("hex");
    await this.prisma.mapperSession.create({
      data: {
        id: randomUUID(),
        osmProfileId: profile.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      },
    });
    return token;
  }

  async profileFromCookie(cookieHeader: string | undefined) {
    const token = readCookie(cookieHeader, this.env.MAPPER_SESSION_COOKIE_NAME);
    if (!token) {
      return null;
    }
    const session = await this.prisma.mapperSession.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { osmProfile: true },
    });
    if (!session || session.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    await this.prisma.mapperSession.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
    return session.osmProfile;
  }

  async requestCode(
    cookieHeader: string | undefined,
    emailRaw: string,
    mail: MailSender,
    ip: string | null,
    contactOptIn = false,
  ): Promise<void> {
    this.requireOsm();
    const profile = await this.profileFromCookie(cookieHeader);
    if (!profile) {
      throw new UnauthorizedException();
    }
    const email = emailRaw.trim().toLowerCase();
    if (!isEmailAddress(email)) {
      throw validationFailed([{ field: "email", message: "Escribe un correo válido." }]);
    }
    if (profile.linkedAt && profile.email && profile.email !== email) {
      throw new ConflictException("Este usuario ya tiene un correo vinculado. Para cambiarlo, escribe al contacto de la instancia.");
    }
    const taken = await this.prisma.osmProfile.findFirst({ where: { email, NOT: { id: profile.id } } });
    if (taken) {
      throw new ConflictException("Ese correo ya está vinculado a otra cuenta de OpenStreetMap.");
    }
    const since = new Date(Date.now() - 60 * 60 * 1000);
    const recent = await this.prisma.osmEmailLinkCode.count({ where: { osmProfileId: profile.id, createdAt: { gte: since } } });
    if (recent >= CODE_LIMIT) {
      throw new HttpException({ statusCode: 429, error: "Too Many Requests", message: "Espera un rato antes de pedir otro código." }, 429);
    }
    if (!smtpReady(this.env)) {
      throw new HttpException(
        {
          statusCode: 503,
          error: "Service Unavailable",
          message: "No se pudo enviar el código porque el correo de salida no está configurado.",
        },
        503,
      );
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.osmEmailLinkCode.updateMany({
        where: { osmProfileId: profile.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      return tx.osmEmailLinkCode.create({
        data: {
          osmProfileId: profile.id,
          email,
          codeHash: hashToken(code),
          contactOptIn,
          expiresAt: new Date(Date.now() + CODE_TTL_MS),
        },
      });
    });
    const mailbox = this.env.MAIL_FROM_DEFAULT || this.env.SMTP_FROM;
    const colors = brandColors(this.env.SITE_PRIMARY_COLOR, this.env.SITE_ACCENT_COLOR);
    const composed = linkCodeMail({
      code,
      siteName: this.env.SITE_NAME,
      pageUrl: `${this.env.PUBLIC_BASE_URL.replace(/\/$/, "")}/me`,
      primary: colors.primary,
      accent: colors.accent,
      showAccent: colors.showAccent,
      logoPath: linkCodeLogoPath(),
    });
    try {
      await mail.send({
        from: mailbox,
        to: email,
        replyTo: mailbox,
        subject: composed.subject,
        text: composed.text,
        html: composed.html,
        attachments: composed.attachments,
      });
    } catch (error) {
      await this.prisma.osmEmailLinkCode.delete({ where: { id: created.id } }).catch(() => undefined);
      const failure = describeMailFailure(error, [this.env.SMTP_PASS, this.env.SMTP_USER, this.env.SMTP_HOST]);
      this.logger.warn(failure.detail);
      throw new HttpException(
        { statusCode: 422, error: "Unprocessable Entity", message: "No se pudo enviar el código. Inténtalo de nuevo más tarde." },
        422,
      );
    }
    void ip;
  }

  async confirmCode(cookieHeader: string | undefined, emailRaw: string, code: string, ip: string | null = null): Promise<void> {
    this.requireOsm();
    const profile = await this.profileFromCookie(cookieHeader);
    if (!profile) {
      throw new UnauthorizedException();
    }
    const email = emailRaw.trim().toLowerCase();
    const pending = await this.prisma.osmEmailLinkCode.findFirst({
      where: { osmProfileId: profile.id, email, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    if (!pending) {
      throw invalidLinkCode();
    }
    const accepted = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT id FROM osm_email_link_codes WHERE id = $1::uuid FOR UPDATE`, pending.id);
      const current = await tx.osmEmailLinkCode.findUnique({ where: { id: pending.id } });
      if (!current || current.consumedAt || current.expiresAt.getTime() <= Date.now()) {
        return false;
      }
      if (!sameHash(current.codeHash, hashToken(code.trim()))) {
        await tx.$executeRawUnsafe(
          `UPDATE osm_email_link_codes
           SET failed_attempts = failed_attempts + 1,
               consumed_at = CASE WHEN failed_attempts + 1 >= $2 THEN now() ELSE consumed_at END
           WHERE id = $1::uuid AND consumed_at IS NULL`,
          pending.id,
          MAX_FAILED_ATTEMPTS,
        );
        return false;
      }
      const taken = await tx.osmProfile.findFirst({ where: { email, NOT: { id: profile.id } } });
      if (taken) {
        throw new ConflictException("Ese correo ya está vinculado a otra cuenta de OpenStreetMap.");
      }
      if (profile.linkedAt && profile.email && profile.email !== email) {
        throw new ConflictException("Este usuario ya tiene un correo vinculado. Para cambiarlo, escribe al contacto de la instancia.");
      }
      await tx.osmProfile.update({ where: { id: profile.id }, data: { email, linkedAt: profile.linkedAt ?? new Date() } });
      await tx.osmEmailLinkCode.update({ where: { id: pending.id }, data: { consumedAt: new Date() } });
      if (current.contactOptIn && this.consents) {
        await this.consents.applyChoice(tx, { email, accepted: true, source: "me", adminUserId: null, ipAddress: ip });
      }
      return true;
    });
    if (!accepted) {
      throw invalidLinkCode();
    }
  }

  async setContactConsent(cookieHeader: string | undefined, accepted: boolean, ip: string | null): Promise<ContactView> {
    this.requireOsm();
    const profile = await this.profileFromCookie(cookieHeader);
    if (!profile) {
      throw new UnauthorizedException();
    }
    if (!profile.email || !profile.linkedAt || !this.consents) {
      throw new ConflictException("Vincula el correo antes de decidir si aceptas que te escriban.");
    }
    await this.consents.choose(profile.email, accepted, "me", null, ip);
    return this.consents.view(profile.email);
  }

  async logout(cookieHeader: string | undefined): Promise<void> {
    const token = readCookie(cookieHeader, this.env.MAPPER_SESSION_COOKIE_NAME);
    if (!token) {
      return;
    }
    await this.prisma.mapperSession.deleteMany({ where: { tokenHash: hashToken(token) } });
  }

  async me(cookieHeader: string | undefined): Promise<MapperView> {
    this.requireOsm();
    const profile = await this.profileFromCookie(cookieHeader);
    if (!profile) {
      throw new UnauthorizedException();
    }
    const linked = Boolean(profile.email && profile.linkedAt);
    const certificates = linked
      ? await this.prisma.certificate.findMany({
          where: { participant: { email: profile.email, erasedAt: null }, event: { deletedAt: null } },
          include: { event: true, badgeAssertion: { select: { slug: true } } },
          orderBy: { createdAt: "desc" },
        })
      : [];
    const badges = await this.prisma.badgeAssertion.findMany({
      where: { osmProfileId: profile.id, badgeClass: { type: "osm_activity" } },
      include: { badgeClass: true },
      orderBy: { issuedAt: "desc" },
    });
    return {
      osmId: profile.osmId.toString(),
      osmUsername: profile.osmUsername,
      linked,
      email: linked ? profile.email : null,
      contact: linked && this.consents ? await this.consents.view(profile.email!) : linked ? { accepted: false, acceptedOn: null } : null,
      certificates: certificates.map((certificate) => ({
        slug: certificate.slug,
        eventName: certificate.event.name,
        roleCode: certificate.roleCode,
        status: certificate.status,
        badgeSlug: certificate.badgeAssertion?.slug ?? null,
      })),
      badges: badges.map((badge) => ({ slug: badge.slug, name: badge.badgeClass.name, status: badge.status })),
    };
  }
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function invalidLinkCode() {
  return validationFailed([{ field: "code", message: "El código no es válido o ya caducó." }]);
}

function sameHash(stored: string, candidate: string): boolean {
  const left = Buffer.from(stored);
  const right = Buffer.from(candidate);
  return left.length === right.length && timingSafeEqual(left, right);
}
