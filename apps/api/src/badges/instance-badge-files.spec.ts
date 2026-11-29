import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { BadgeDocumentController } from "./badges.controller";
import { DEFAULT_BADGE_SVG } from "./default-badge";
import { instanceBadgeSvg, instanceSharePng } from "./instance-badge-files";
import { SHARE_PNG } from "./share-image";

const assetDir = path.resolve(__dirname, "../../assets/badges/osm_lat");

describe("instance badge files", () => {
  it("serves the osm.lat medal and a 1200 by 630 share image", async () => {
    const svgFile = readFileSync(path.join(assetDir, "badge.svg"));
    const pngFile = readFileSync(path.join(assetDir, "share.png"));
    const controller = controllerFor("osm_lat");
    const svg = controller.defaultImage();
    const png = await readStream(controller.shareImage().getStream());
    assert.equal(sha256(svg), sha256(svgFile));
    assert.equal(svg.includes("<script"), false);
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 630);
    assert.equal(sha256(png), sha256(pngFile));
    assert.equal(instanceBadgeSvg("osm_lat"), svg);
    assert.equal(instanceSharePng("osm_lat").equals(png), true);
  });

  it("keeps the embedded defaults when the instance has no files", async () => {
    const controller = controllerFor("ac3");
    const png = await readStream(controller.shareImage().getStream());
    assert.equal(controller.defaultImage(), DEFAULT_BADGE_SVG);
    assert.equal(png.equals(SHARE_PNG), true);
    assert.match(DEFAULT_BADGE_SVG, /Insignia/);
  });
});

function controllerFor(instance: "osm_lat" | "ac3"): BadgeDocumentController {
  return new BadgeDocumentController({ INSTANCE: instance } as never, {} as never, {} as never);
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

async function readStream(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
