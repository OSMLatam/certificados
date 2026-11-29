import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { metricValue, parseOsmPublicUserXml, ruleMatches } from "./osm-user";

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6">
  <user id="21564944" display_name="AngocA" account_created="2015-03-01T00:00:00Z">
    <changesets count="1540"/>
    <traces count="12"/>
  </user>
</osm>`;

describe("OSM user metrics", () => {
  const now = new Date("2026-11-28T00:00:00Z");

  it("reads the user API and awards 100 changesets without shrinking a short count", () => {
    const user = parseOsmPublicUserXml(xml);
    assert.ok(user);
    assert.equal(user.id, "21564944");
    assert.equal(user.displayName, "AngocA");
    assert.equal(metricValue(user, "changesets_count", now), 1540);
    assert.equal(metricValue(user, "traces_count", now), 12);
    assert.equal(ruleMatches(user, { metric: "changesets_count", operator: ">=", value: 100 }, now), true);
    assert.equal(ruleMatches(user, { metric: "changesets_count", operator: ">=", value: 10000 }, now), false);
    assert.equal(ruleMatches({ ...user, changesets: 12 }, { metric: "changesets_count", operator: ">=", value: 100 }, now), false);
    assert.ok((metricValue(user, "account_age_years", now) ?? 0) >= 10);
    assert.equal(metricValue(user, "mapping_days", now), null);
    assert.equal(metricValue(user, "diary_entries", now), null);
  });

  it("returns null when the username does not exist", () => {
    assert.equal(parseOsmPublicUserXml("<osm></osm>"), null);
  });
});
