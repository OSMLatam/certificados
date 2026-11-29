import { Inject, Injectable } from "@nestjs/common";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { parseOsmPublicUserXml, type OsmUserSnapshot } from "./osm-user";

export type OsmDirectory = {
  userByName(username: string): Promise<OsmUserSnapshot | null>;
  userById(id: string): Promise<OsmUserSnapshot | null>;
};

@Injectable()
export class OsmApiClient implements OsmDirectory {
  constructor(@Inject(ENV) private readonly env: AppEnv) {}

  userByName(username: string): Promise<OsmUserSnapshot | null> {
    return this.read(`${this.base()}/user/${encodeURIComponent(username)}`);
  }

  userById(id: string): Promise<OsmUserSnapshot | null> {
    return this.read(`${this.base()}/user/${encodeURIComponent(id)}`);
  }

  private base(): string {
    return this.env.OSM_API_BASE_URL.replace(/\/$/, "");
  }

  private async read(url: string): Promise<OsmUserSnapshot | null> {
    const response = await fetch(url, {
      headers: { accept: "application/xml", "user-agent": this.env.OSM_API_USER_AGENT },
    });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`OSM user lookup failed (${response.status})`);
    }
    return parseOsmPublicUserXml(await response.text());
  }
}
