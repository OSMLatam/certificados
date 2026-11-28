import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { badgePage } from "./badge-page";
import { SHARE_IMAGE_HEIGHT, SHARE_IMAGE_WIDTH, SHARE_PNG, shareImageUrl } from "./share-image";
import type { PublicChrome } from "../certificates/public-chrome";

const chrome: PublicChrome = {
  siteName: "Certificados",
  footerText: "",
  creditEnabled: false,
  softwareName: "certificados",
  softwareRepoUrl: "https://github.com/OSMLatam/certificados",
  creditText: "",
};

describe("share image", () => {
  it("is a png large enough for a social preview", () => {
    assert.equal(SHARE_PNG.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(SHARE_PNG.readUInt32BE(16), SHARE_IMAGE_WIDTH);
    assert.equal(SHARE_PNG.readUInt32BE(20), SHARE_IMAGE_HEIGHT);
    assert.equal(SHARE_PNG.length < 300_000, true);
    assert.equal(shareImageUrl("https://certificados.osm.lat/c/AbC123xyZ"), "https://certificados.osm.lat/badges/share.png");
    assert.equal(shareImageUrl("/c/AbC123xyZ"), undefined);
  });

  it("offers the assertion link instead of a backpack site", () => {
    const html = badgePage("abcdEFGH1234", chrome, "org@osm.lat", "https://certificados.osm.lat/b/abcdEFGH1234");
    assert.match(html, /Copiar enlace de la insignia/);
    assert.match(html, /pégalo allí/);
    assert.equal(html.includes("badgr.com"), false);
    assert.equal(html.includes("openbadgepassport.com"), false);
    assert.match(html, /property="og:image" content="https:\/\/certificados\.osm\.lat\/badges\/share\.png"/);
    assert.match(html, /property="og:image:width" content="1200"/);
    assert.match(html, /property="og:image:height" content="630"/);
    assert.match(html, /name="twitter:image" content="https:\/\/certificados\.osm\.lat\/badges\/share\.png"/);
    assert.equal(html.includes("default.svg"), false);
  });
});