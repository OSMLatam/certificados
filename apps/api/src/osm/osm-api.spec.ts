import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AppEnv } from "../config/env";
import { OsmAccountDeleted, OsmApiClient } from "./osm-api";

const base = "https://api.openstreetmap.org/api/0.6";
const userAgent = "CertificadosOSMLatam/1.0 (contact@osm.lat)";

function client(): OsmApiClient {
  return new OsmApiClient({ OSM_API_BASE_URL: `${base}/`, OSM_API_USER_AGENT: userAgent } as AppEnv);
}

function userXml(id: string, name: string, changesets: number): string {
  return `<?xml version="1.0" encoding="UTF-8"?><osm version="0.6"><user id="${id}" display_name="${name}" account_created="2015-01-01T00:00:00Z"><changesets count="${changesets}"/><traces count="1"/></user></osm>`;
}

describe("OSM API name resolution", { concurrency: 1 }, () => {
  it("resolves a mapper with changesets by uid and never calls /user/{name}", async () => {
    const calls: { url: string; at: number; userAgent: string | null }[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({ url, at: Date.now(), userAgent: headers.get("user-agent") });
      if (url.startsWith(`${base}/changesets?`)) {
        const parsed = new URL(url);
        assert.equal(parsed.searchParams.get("display_name"), "editor");
        assert.equal(parsed.searchParams.get("limit"), "1");
        const xml = `<osm version="0.6"><changeset id="9" user="editor" uid="42" created_at="2024-01-01T00:00:00Z" open="false"><discussion><comment uid="99" user="other" date="2024-01-02T00:00:00Z">hola</comment></discussion></changeset></osm>`;
        return new Response(xml, { status: 200 });
      }
      if (url === `${base}/user/42`) {
        return new Response(userXml("42", "editor", 40), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    };
    try {
      const user = await client().resolveByName(" editor ");
      assert.ok(user);
      assert.equal(user.id, "42");
      assert.equal(user.displayName, "editor");
      assert.equal(user.changesets, 40);
      assert.deepEqual(
        calls.map((call) => call.url),
        [`${base}/changesets?display_name=editor&limit=1`, `${base}/user/42`],
      );
      assert.equal(calls.every((call) => call.userAgent === userAgent), true);
      const first = calls[0];
      const second = calls[1];
      assert.ok(first && second);
      assert.ok(second.at - first.at >= 450);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("returns null for a mapper with no changesets and for an unknown name", async () => {
    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("display_name=silent")) {
        return new Response("<osm version=\"0.6\"></osm>", { status: 200 });
      }
      if (url.includes("display_name=nobody")) {
        return new Response("not found", { status: 404 });
      }
      return new Response("unexpected", { status: 500 });
    };
    try {
      const api = client();
      assert.equal(await api.resolveByName("silent"), null);
      assert.equal(await api.resolveByName("nobody"), null);
    } finally {
      globalThis.fetch = original;
    }
    assert.deepEqual(calls, [
      `${base}/changesets?display_name=silent&limit=1`,
      `${base}/changesets?display_name=nobody&limit=1`,
    ]);
  });

  it("reads a numeric id and treats 404 as a missing user", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === `${base}/user/13817026`) {
        return new Response(userXml("13817026", "angoca81", 10), { status: 200 });
      }
      if (url === `${base}/user/999`) {
        return new Response("not found", { status: 404 });
      }
      return new Response("unexpected", { status: 500 });
    };
    try {
      const api = client();
      const user = await api.userById("13817026");
      assert.equal(user?.displayName, "angoca81");
      assert.equal(await api.userById("999"), null);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("treats 410 as a deleted account", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === `${base}/user/7`) {
        return new Response("gone", { status: 410 });
      }
      return new Response("unexpected", { status: 500 });
    };
    try {
      await assert.rejects(() => client().userById("7"), (error: unknown) => error instanceof OsmAccountDeleted && error.osmId === "7");
    } finally {
      globalThis.fetch = original;
    }
  });
});
