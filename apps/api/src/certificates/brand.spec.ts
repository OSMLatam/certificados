import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { brandColors, contrastRatio, iconLinks, safeBrandUrl } from "./brand";

describe("instance brand colors", () => {
  it("keeps the AC3 blue for text and buttons and the coral only where it clears AA", () => {
    const brand = brandColors("#001487", "#FF6B5D");
    assert.equal(brand.primary, "#001487");
    assert.equal(brand.showAccent, true);
    assert.ok(contrastRatio("#001487", "#f4f7f4") >= 4.5);
    assert.ok(contrastRatio("#ffffff", "#001487") >= 4.5);
    assert.ok(contrastRatio("#ff6b5d", "#001487") >= 3);
    assert.ok(contrastRatio("#ff6b5d", "#ffffff") < 3);
  });

  it("falls back when a primary color would fail as a button or a link", () => {
    const brand = brandColors("#7ebc6f", "#0b3d0b");
    assert.equal(brand.primary, "#0b3d0b");
    assert.equal(brand.showAccent, false);
  });

  it("links the favicon sizes that ship next to the 32px file", () => {
    const html = iconLinks("/assets/favicon-32.png");
    assert.match(html, /sizes="32x32" href="\/assets\/favicon-32.png"/);
    assert.match(html, /sizes="16x16" href="\/assets\/favicon-16.png"/);
    assert.match(html, /apple-touch-icon" sizes="180x180" href="\/assets\/favicon-180.png"/);
    const versioned = iconLinks("/assets/favicon-32.png?v=osm-latam");
    assert.match(versioned, /href="\/assets\/favicon-32.png\?v=osm-latam"/);
    assert.match(versioned, /href="\/assets\/favicon-16.png\?v=osm-latam"/);
    assert.match(versioned, /href="\/assets\/favicon-180.png\?v=osm-latam"/);
    assert.equal(iconLinks("javascript:alert(1)"), "");
    assert.equal(safeBrandUrl("//evil.example/logo.svg"), null);
  });
});
