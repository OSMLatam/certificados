import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { parse } from "yaml";

type Operation = { operationId?: string; responses?: Record<string, unknown> };
type Document = {
  info: { title: string; license?: { name?: string }; contact?: { url?: string } };
  externalDocs?: { url?: string };
  paths: Record<string, Record<string, Operation>>;
};

const document = parse(readFileSync(path.resolve(__dirname, "../openapi.yaml"), "utf8")) as Document;

const METHODS = ["get", "post", "patch", "delete", "put"];

describe("openapi", () => {
  it("names the software, the MIT license, and the repository", () => {
    assert.equal(document.info.title, "certificados");
    assert.equal(document.info.license?.name, "MIT");
    assert.equal(document.externalDocs?.url, "https://github.com/OSMLatam/certificados");
    assert.equal(document.info.contact?.url, "https://github.com/OSMLatam/certificados");
  });

  it("covers phase 1 routes and the phase 2 and 3 routes that shipped", () => {
    const paths = Object.keys(document.paths);
    for (const required of [
      "/health",
      "/ready",
      "/status",
      "/api/v1/admin/auth/me",
      "/api/v1/admin/users",
      "/api/v1/admin/users/{id}",
      "/api/v1/admin/audit-log",
      "/api/v1/admin/events",
      "/api/v1/admin/events/{id}/participants/import",
      "/api/v1/admin/events/{id}/pregenerated/import",
      "/api/v1/admin/certificates/{id}/retry-issue",
      "/api/v1/admin/certificates/{id}/revoke",
      "/api/v1/public/search",
      "/api/v1/public/certificates/{slug}",
      "/api/v1/public/certificates/{slug}/file",
      "/api/v1/admin/events/{id}/participants/{participantId}",
      "/api/v1/admin/events/{id}/participants/{participantId}/reissue",
      "/api/v1/admin/participants/search",
      "/api/v1/admin/participants/{id}/erase",
      "/api/v1/admin/certificates/{id}/send-link",
      "/api/v1/admin/instance/legal",
      "/api/v1/admin/badges/{id}/revoke",
      "/api/v1/public/badges/{slug}",
      "/api/v1/verify/c/{slug}",
      "/api/v1/verify/b/{slug}",
      "/badges/issuer.json",
      "/badges/revocations.json",
      "/badges/classes/{id}",
      "/badges/assertions/{uuid}",
      "/api/v1/admin/osm-badges",
      "/api/v1/admin/osm-badges/import",
      "/api/v1/admin/osm-badges/sync/{id}",
      "/api/v1/public/badges/osm",
      "/api/v1/public/me",
      "/api/v1/public/me/logout",
      "/api/v1/public/me/link-email",
      "/api/v1/public/me/link-email/confirm",
    ]) {
      assert.equal(paths.includes(required), true, required);
    }
  });

  it("gives every operation a unique id", () => {
    const ids = Object.values(document.paths).flatMap((pathItem) =>
      METHODS.filter((method) => method in pathItem).map((method) => pathItem[method]?.operationId),
    );
    assert.equal(ids.every((id) => typeof id === "string" && id.length > 0), true);
    assert.equal(new Set(ids).size, ids.length);
  });
});
