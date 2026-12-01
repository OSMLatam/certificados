import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CheckCache, osmJobState, probe, readyReport, turnstileState, type ReadyChecks } from "./ready-report";

const up: ReadyChecks = {
  database: "up",
  storage: "up",
  redis: "up",
  smtp: "up",
  osm_api: "up",
  osm_job: "up",
  turnstile: "up",
};

describe("ready report", () => {
  it("stays ready when an optional check is down and marks the report degraded", () => {
    for (const name of ["smtp", "osm_api", "redis", "osm_job"] as const) {
      const checks = { ...up, [name]: "down" };
      const report = readyReport(checks);
      assert.equal(report.status, "ok");
      assert.equal(report.degraded, true);
      assert.equal(report.checks[name], "down");
      assert.equal(JSON.stringify(report).includes("Error"), false);
    }
  });

  it("fails ready when the database or the storage is down", () => {
    assert.equal(readyReport({ ...up, database: "down" }).status, "error");
    assert.equal(readyReport({ ...up, storage: "down" }).status, "error");
  });

  it("does not treat a missing optional component as a failure", () => {
    const report = readyReport({ ...up, redis: "not_configured", smtp: "not_configured", osm_api: "not_configured", osm_job: "not_configured", turnstile: "not_configured" });
    assert.equal(report.status, "ok");
    assert.equal(report.degraded, false);
  });

  it("reads turnstile from configuration and the nightly job from its recent runs", () => {
    assert.equal(turnstileState("", ""), "not_configured");
    assert.equal(turnstileState("site", ""), "not_configured");
    assert.equal(turnstileState("site", "secret"), "up");
    assert.equal(osmJobState([]), "down");
    assert.equal(osmJobState([{ ok: true, failed: 0 }]), "up");
    assert.equal(osmJobState([{ ok: false, failed: 0 }]), "down");
    assert.equal(osmJobState([{ ok: true, failed: 2 }]), "down");
  });

  it("times out a hung check and caches a result for five minutes", async () => {
    assert.equal(await probe(false, async () => undefined), "not_configured");
    assert.equal(await probe(true, async () => undefined), "up");
    assert.equal(
      await probe(true, () => new Promise(() => undefined), 20),
      "down",
    );
    let calls = 0;
    let clock = 0;
    const cache = new CheckCache(5 * 60 * 1000, () => clock);
    const first = await cache.read(async () => {
      calls += 1;
      return "down";
    });
    clock = 4 * 60 * 1000;
    const second = await cache.read(async () => {
      calls += 1;
      return "up";
    });
    clock = 5 * 60 * 1000;
    const third = await cache.read(async () => {
      calls += 1;
      return "up";
    });
    assert.equal(first, "down");
    assert.equal(second, "down");
    assert.equal(third, "up");
    assert.equal(calls, 2);
  });
});
