import { CanActivate, ExecutionContext, HttpException, Injectable } from "@nestjs/common";
import type { AdminRequest } from "../auth/admin.guard";
import { PermalinkThrottle } from "../pdf/permalink-throttle";

type ThrottledReply = { setHeader(name: string, value: string): void };

const SEARCHES_PER_MINUTE = 60;

@Injectable()
export class ParticipantSearchThrottleGuard implements CanActivate {
  private readonly throttle = new PermalinkThrottle(SEARCHES_PER_MINUTE, 60_000);

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    const response = context.switchToHttp().getResponse<ThrottledReply>();
    const decision = this.throttle.consume(request.adminUser?.id || "unknown");
    if (!decision.ok) {
      response.setHeader("Retry-After", String(decision.retryAfter));
      throw new HttpException(
        {
          statusCode: 429,
          error: "Too Many Requests",
          message: "Demasiadas búsquedas. Espera un momento.",
        },
        429,
      );
    }
    return true;
  }
}
