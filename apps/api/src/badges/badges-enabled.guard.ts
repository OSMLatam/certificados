import { CanActivate, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";

@Injectable()
export class BadgesEnabledGuard implements CanActivate {
  constructor(@Inject(ENV) private readonly env: AppEnv) {}

  canActivate(): boolean {
    if (!this.env.BADGES_ENABLED) {
      throw new NotFoundException();
    }
    return true;
  }
}
