import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { osmActivityCatalog } from "./osm-catalog";

describe("OSM activity catalog", () => {
  it("seeds the API metrics from the user endpoint and leaves the rest to CSV", () => {
    const catalog = osmActivityCatalog();
    const changesets = catalog.find((item) => item.code === "osm-changesets-100");
    assert.ok(changesets);
    assert.equal(changesets.source, "osm_api");
    assert.deepEqual({ metric: changesets.metric, value: changesets.value }, { metric: "changesets_count", value: 100 });
    assert.equal(catalog.find((item) => item.code === "osm-account-5y")?.source, "osm_api");
    assert.equal(catalog.find((item) => item.code === "osm-traces-1000")?.source, "osm_api");
    assert.equal(catalog.find((item) => item.code === "osm-mapping-days-30")?.source, "manual_import");
    assert.equal(catalog.find((item) => item.code === "osm-diary-5")?.source, "manual_import");
    assert.equal(new Set(catalog.map((item) => item.code)).size, catalog.length);
  });
});
