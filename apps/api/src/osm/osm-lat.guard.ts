import { CanActivate, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";

/** Public OSM pages and the mapper account exist only on the osm.lat instance. */
@Injectable()
export class OsmLatGuard implements CanActivate {
  constructor(@Inject(ENV) private readonly env: AppEnv) {}

  canActivate(): boolean {
    if (this.env.INSTANCE !== "osm_lat") {
      throw new NotFoundException();
    }
    return true;
  }
}
