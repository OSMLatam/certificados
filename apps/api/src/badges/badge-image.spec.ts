import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { badgeImageHeaders, badgeImageStorageKey, badgeUploadBytes, inspectBadgeImage, resolveBadgeImage } from "./badge-image";

const png1x1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const cleanSvg = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><circle cx="128" cy="128" r="40" fill="#0b3d0b"/></svg>`,
);
const fragmentSvg = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg"><defs><circle id="dot" r="4"/></defs><use href="#dot"/></svg>`,
);

describe("badge image files", () => {
  it("accepts a square PNG and a plain SVG, and rejects a script or an external link", () => {
    const png = inspectBadgeImage(squarePng(256));
    assert.equal(png.ok, true);
    if (png.ok) {
      assert.equal(png.file.extension, "png");
    }
    assert.equal(inspectBadgeImage(cleanSvg).ok, true);
    assert.equal(inspectBadgeImage(fragmentSvg).ok, true);
    assert.equal(inspectBadgeImage(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`)).ok, false);
    const external = inspectBadgeImage(
      Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/a.png"/></svg>`),
    );
    assert.equal(external.ok, false);
    if (!external.ok) {
      assert.match(external.message, /El SVG tiene elementos no permitidos/);
    }
    const handler = inspectBadgeImage(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>`));
    assert.equal(handler.ok, false);
  });

  it("rejects a PNG that is not square or is outside 256 to 2048 px", () => {
    const wide = squarePng(256);
    wide.writeUInt32BE(512, 20);
    const notSquare = inspectBadgeImage(wide);
    assert.equal(notSquare.ok, false);
    if (!notSquare.ok) {
      assert.equal(notSquare.message, "La imagen tiene que ser cuadrada.");
    }
    const huge = inspectBadgeImage(squarePng(2049));
    assert.equal(huge.ok, false);
    if (!huge.ok) {
      assert.equal(huge.message, "La imagen tiene que medir entre 256 y 2048 px por lado.");
    }
    const tiny = inspectBadgeImage(squarePng(255));
    assert.equal(tiny.ok, false);
    const oversized = Buffer.alloc(1024 * 1024 + 1);
    squarePng(256).copy(oversized);
    assert.equal(inspectBadgeImage(oversized).ok, false);
  });

  it("requires an SVG to start as XML or svg, and reads a multipart body down to that file", () => {
    const wrapped = Buffer.concat([
      Buffer.from("------WebKitFormBoundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"badge.svg\"\r\n\r\n"),
      Buffer.from("\uFEFF"),
      Buffer.from(`<?xml version="1.0"?>\n${cleanSvg.toString("utf8")}`),
      Buffer.from("\r\n------WebKitFormBoundary--\r\n"),
    ]);
    assert.equal(inspectBadgeImage(wrapped).ok, false);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const jpegResult = inspectBadgeImage(jpeg);
    assert.equal(jpegResult.ok, false);
    if (!jpegResult.ok) {
      assert.equal(jpegResult.message, "La imagen tiene que ser PNG o SVG.");
    }
    const withField = Buffer.concat([
      Buffer.from("------WebKitFormBoundary\r\nContent-Disposition: form-data; name=\"note\"\r\n\r\nhola"),
      Buffer.from("\r\n"),
      wrapped,
    ]);
    const note = badgeUploadBytes("multipart/form-data; boundary=----WebKitFormBoundary", withField);
    assert.equal(note.ok, true);
    if (note.ok) {
      assert.equal(note.buffer.includes(Buffer.from("hola")), false);
      assert.equal(inspectBadgeImage(note.buffer).ok, true);
    }
    const extracted = badgeUploadBytes("multipart/form-data; boundary=----WebKitFormBoundary", wrapped);
    assert.equal(extracted.ok, true);
    if (extracted.ok) {
      assert.equal(inspectBadgeImage(extracted.buffer).ok, true);
    }
  });

  it("picks the class image, then the event, the instance, the site logo, and the default", () => {
    const base = "https://certificados.osm.lat";
    const classKey = badgeImageStorageKey("a".repeat(64), "png");
    const eventKey = badgeImageStorageKey("b".repeat(64), "svg");
    const issuerKey = badgeImageStorageKey("c".repeat(64), "png");
    assert.equal(resolveBadgeImage({ baseUrl: base, siteLogoUrl: "https://cdn.example/logo.png", classKey, eventKey, issuerKey }).source, "class");
    assert.equal(resolveBadgeImage({ baseUrl: base, siteLogoUrl: "https://cdn.example/logo.png", eventKey, issuerKey }).source, "event");
    assert.equal(resolveBadgeImage({ baseUrl: base, siteLogoUrl: "https://cdn.example/logo.png", issuerKey }).source, "instance");
    assert.equal(resolveBadgeImage({ baseUrl: base, siteLogoUrl: "https://cdn.example/logo.png" }).url, "https://cdn.example/logo.png");
    assert.equal(resolveBadgeImage({ baseUrl: base, siteLogoUrl: "" }).url, `${base}/badges/default.svg`);
  });

  it("serves SVG with a locked content security policy and PNG as an image", () => {
    const svg = badgeImageHeaders("svg");
    assert.equal(svg["Content-Type"], "image/svg+xml; charset=utf-8");
    assert.equal(svg["Content-Security-Policy"], "default-src 'none'; style-src 'unsafe-inline'");
    assert.equal(svg["X-Content-Type-Options"], "nosniff");
    assert.match(svg["Cache-Control"] ?? "", /immutable/);
    assert.equal(badgeImageHeaders("png")["Content-Type"], "image/png");
    assert.equal(badgeImageHeaders("png")["Content-Security-Policy"], undefined);
  });
});

function squarePng(side: number): Buffer {
  const copy = Buffer.from(png1x1);
  copy.writeUInt32BE(side, 16);
  copy.writeUInt32BE(side, 20);
  return copy;
}
