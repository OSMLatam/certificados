import { CanActivate, ExecutionContext, HttpException, Inject, Injectable } from "@nestjs/common";
import { readCookie } from "../auth/cookies";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { PermalinkThrottle } from "../pdf/permalink-throttle";
import { PrismaService } from "../prisma/prisma.service";
import { hashToken } from "./mapper.service";

const CONFIRM_LIMIT = 10;
const CONFIRM_WINDOW_MS = 60_000;

type ThrottledRequest = { ip?: string; headers: { cookie?: string } };
type ThrottledReply = { setHeader(name: string, value: string): void };

@Injectable()
export class ConfirmThrottleGuard implements CanActivate {
  private readonly byIp = new PermalinkThrottle(CONFIRM_LIMIT, CONFIRM_WINDOW_MS);
  private readonly byProfile = new PermalinkThrottle(CONFIRM_LIMIT, CONFIRM_WINDOW_MS);

  constructor(
    @Inject(ENV) private readonly env: AppEnv,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ThrottledRequest>();
    const response = context.switchToHttp().getResponse<ThrottledReply>();
    this.reject(this.byIp.consume(request.ip || "unknown"), response);
    const profileId = await this.profileId(request.headers.cookie);
    if (profileId) {
      this.reject(this.byProfile.consume(profileId), response);
    }
    return true;
  }

  private async profileId(cookieHeader: string | undefined): Promise<string | null> {
    const token = readCookie(cookieHeader, this.env.MAPPER_SESSION_COOKIE_NAME);
    if (!token) {
      return null;
    }
    const session = await this.prisma.mapperSession.findUnique({
      where: { tokenHash: hashToken(token) },
      select: { osmProfileId: true, expiresAt: true },
    });
    if (!session || session.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    return session.osmProfileId;
  }

  private reject(decision: { ok: true } | { ok: false; retryAfter: number }, response: ThrottledReply): void {
    if (decision.ok) {
      return;
    }
    response.setHeader("Retry-After", String(decision.retryAfter));
    throw new HttpException(
      { statusCode: 429, error: "Too Many Requests", message: "Demasiados intentos. Espera un momento antes de confirmar el código." },
      429,
    );
  }
}
