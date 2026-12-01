import { Inject, Injectable } from "@nestjs/common";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { parseChangesetUid, parseOsmPublicUserXml, type OsmUserSnapshot } from "./osm-user";

export type OsmDirectory = {
  userById(id: string): Promise<OsmUserSnapshot | null>;
  resolveByName(username: string): Promise<OsmUserSnapshot | null>;
};

/** OSM answers 410 Gone when the account was deleted. 404 stays "not found". */
export class OsmAccountDeleted extends Error {
  readonly name = "OsmAccountDeleted";

  constructor(readonly osmId: string | null) {
    super("OSM account deleted");
  }
}

// The public API allows about two requests per second. One queue keeps every call under that.
const OSM_REQUEST_GAP_MS = 500;

@Injectable()
export class OsmApiClient implements OsmDirectory {
  private tail: Promise<void> = Promise.resolve();
  private nextAt = 0;

  constructor(@Inject(ENV) private readonly env: AppEnv) {}

  async userById(id: string): Promise<OsmUserSnapshot | null> {
    const response = await this.request(`${this.base()}/user/${encodeURIComponent(id)}`);
    if (response.status === 404) {
      return null;
    }
    if (response.status === 410) {
      throw new OsmAccountDeleted(id);
    }
    if (!response.ok) {
      throw new Error(`OSM user lookup failed (${response.status})`);
    }
    return parseOsmPublicUserXml(await response.text());
  }

  async resolveByName(username: string): Promise<OsmUserSnapshot | null> {
    const name = username.trim();
    if (!name) {
      return null;
    }
    const xml = await this.readXml(`${this.base()}/changesets?display_name=${encodeURIComponent(name)}&limit=1`);
    if (!xml) {
      return null;
    }
    const uid = parseChangesetUid(xml);
    if (!uid) {
      return null;
    }
    return this.userById(uid);
  }

  private base(): string {
    return this.env.OSM_API_BASE_URL.replace(/\/$/, "");
  }

  private async readXml(url: string): Promise<string | null> {
    const response = await this.request(url);
    if (response.status === 404) {
      return null;
    }
    if (response.status === 410) {
      throw new OsmAccountDeleted(null);
    }
    if (!response.ok) {
      throw new Error(`OSM user lookup failed (${response.status})`);
    }
    return response.text();
  }

  private request(url: string): Promise<Response> {
    const run = this.tail.then(async () => {
      const wait = this.nextAt - Date.now();
      if (wait > 0) {
        await delay(wait);
      }
      this.nextAt = Date.now() + OSM_REQUEST_GAP_MS;
      return fetch(url, {
        headers: { accept: "application/xml", "user-agent": this.env.OSM_API_USER_AGENT },
      });
    });
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
