import { Controller, HttpCode, HttpException, Inject, Injectable, Logger, NotFoundException, Param, Post, Req, UseGuards } from "@nestjs/common";
import { AdminGuard, type AdminRequest } from "../auth/admin.guard";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { validationFailed } from "../common/http";
import { domainAllowed, formatMailbox, instanceMailbox, isEmailAddress, rejectedDomainMessage, smtpReady, type Mailbox } from "../mail/mail-address";
import { OutboundMail, type MailSender } from "../mail/outbound-mail";
import { PrismaService } from "../prisma/prisma.service";

const PER_CERTIFICATE_MS = 15 * 60 * 1000;
const PER_INSTANCE_HOUR = 50;

@Injectable()
export class SendLinkService {
  private readonly logger = new Logger(SendLinkService.name);

  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async send(adminUserId: string, certificateId: string, ipAddress: string | null, mail: MailSender): Promise<{ ok: true }> {
    if (!smtpReady(this.env)) {
      throw new HttpException(
        { statusCode: 503, error: "Service Unavailable", message: "Falta configurar el correo de salida" },
        503,
      );
    }
    const certificate = await this.prisma.certificate.findUnique({
      where: { id: certificateId },
      include: { participant: true, event: true },
    });
    if (!certificate || certificate.event.deletedAt) {
      throw new NotFoundException();
    }
    if (!certificate.participant.email || certificate.participant.erasedAt) {
      throw validationFailed([{ field: "email", message: "Esta persona no tiene correo." }]);
    }
    if (certificate.status === "revoked") {
      throw validationFailed([{ field: "status", message: "El certificado está revocado." }]);
    }
    const from = senderFor(this.env, certificate.event);
    const replyTo = certificate.event.replyTo?.trim() || from.address;
    const permalink = `${this.env.PUBLIC_BASE_URL.replace(/\/$/, "")}/c/${certificate.slug}`;
    const message = {
      from: formatMailbox(from),
      to: certificate.participant.email,
      replyTo,
      subject: `Tu certificado de ${certificate.event.name}`,
      text: `Hola.\n\nEste es el enlace de tu certificado de ${certificate.event.name}:\n${permalink}\n\n${this.env.SITE_NAME}`,
    };
    const reservedId = await this.reserve(certificate.id, adminUserId, ipAddress, message.from, replyTo);
    try {
      await mail.send(message);
    } catch (error) {
      const failure = describeMailFailure(error, [this.env.SMTP_PASS, this.env.SMTP_USER]);
      await this.prisma.auditLog.delete({ where: { id: reservedId } }).catch(() => undefined);
      await this.prisma.auditLog
        .create({
          data: {
            adminUserId,
            action: "certificate_send_link_failed",
            entityType: "certificate",
            entityId: certificate.id,
            ipAddress,
            metadata: { from: message.from, replyTo, error: failure.detail },
          },
        })
        .catch(() => undefined);
      this.logger.warn(failure.publicMessage);
      throw new HttpException({ statusCode: 502, error: "Bad Gateway", message: failure.publicMessage }, 502);
    }
    return { ok: true };
  }

  private async reserve(
    certificateId: string,
    adminUserId: string,
    ipAddress: string | null,
    from: string,
    replyTo: string,
  ): Promise<string> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT id FROM certificates WHERE id = $1::uuid FOR UPDATE`, certificateId);
      const sinceCertificate = new Date(Date.now() - PER_CERTIFICATE_MS);
      const recent = await tx.auditLog.count({
        where: { action: "certificate_send_link", entityId: certificateId, createdAt: { gte: sinceCertificate } },
      });
      if (recent > 0) {
        throw new HttpException(
          { statusCode: 429, error: "Too Many Requests", message: "Ese enlace ya se envió hace menos de 15 minutos." },
          429,
        );
      }
      const sinceHour = new Date(Date.now() - 60 * 60 * 1000);
      const hourCount = await tx.auditLog.count({
        where: { action: "certificate_send_link", createdAt: { gte: sinceHour } },
      });
      if (hourCount >= PER_INSTANCE_HOUR) {
        throw new HttpException(
          { statusCode: 429, error: "Too Many Requests", message: "Se alcanzó el tope de correos de esta hora." },
          429,
        );
      }
      const row = await tx.auditLog.create({
        data: {
          adminUserId,
          action: "certificate_send_link",
          entityType: "certificate",
          entityId: certificateId,
          ipAddress,
          metadata: { from, replyTo },
        },
      });
      return row.id;
    });
  }
}

@Controller("admin/certificates")
@UseGuards(AdminGuard)
export class SendLinkController {
  constructor(
    @Inject(SendLinkService) private readonly links: SendLinkService,
    @Inject(OutboundMail) private readonly mail: OutboundMail,
  ) {}

  @Post(":id/send-link")
  @HttpCode(200)
  send(@Req() request: AdminRequest & { ip?: string }, @Param("id") id: string) {
    return this.links.send(request.adminUser!.id, id, request.ip ?? null, this.mail);
  }
}

export function describeMailFailure(error: unknown, secrets: string[]): { detail: string; publicMessage: string } {
  const raw = error instanceof Error && error.message.trim() ? error.message : "el servidor de correo rechazó el envío";
  let detail = raw.replace(/\s+/g, " ").trim();
  for (const secret of secrets) {
    if (secret) {
      detail = detail.split(secret).join("***");
    }
  }
  if (detail.length > 180) {
    detail = `${detail.slice(0, 177)}…`;
  }
  return { detail, publicMessage: `No se pudo enviar el correo: ${detail}` };
}

function senderFor(
  env: AppEnv,
  event: { mailFromName: string | null; mailFromAddress: string | null },
): Mailbox {
  const fallback = instanceMailbox(env);
  const address = event.mailFromAddress?.trim().toLowerCase() ?? "";
  if (address) {
    if (!isEmailAddress(address) || !domainAllowed(env, address)) {
      throw validationFailed([{ field: "mailFromAddress", message: rejectedDomainMessage(env) }]);
    }
    return { name: event.mailFromName?.trim() || fallback?.name || "", address };
  }
  if (!fallback) {
    throw new HttpException(
      { statusCode: 503, error: "Service Unavailable", message: "Falta configurar el correo de salida" },
      503,
    );
  }
  return fallback;
}
