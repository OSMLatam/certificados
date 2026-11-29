import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_BADGE_SVG } from "./default-badge";
import { SHARE_PNG } from "./share-image";

type InstanceFiles = { svg: string; png: Buffer };

const cache = new Map<string, InstanceFiles>();

/** Files under assets/badges/<instance>/, read once per instance. Missing files keep the embedded art. */
export function instanceBadgeSvg(instance: string): string {
  return load(instance).svg;
}

export function instanceSharePng(instance: string): Buffer {
  return load(instance).png;
}

function load(instance: string): InstanceFiles {
  const cached = cache.get(instance);
  if (cached) {
    return cached;
  }
  const directory = path.join(assetRoot(), instance);
  const svgPath = path.join(directory, "badge.svg");
  const pngPath = path.join(directory, "share.png");
  const files: InstanceFiles = {
    svg: existsSync(svgPath) ? readFileSync(svgPath, "utf8") : DEFAULT_BADGE_SVG,
    png: existsSync(pngPath) ? readFileSync(pngPath) : SHARE_PNG,
  };
  cache.set(instance, files);
  return files;
}

function assetRoot(): string {
  const copiedNextToDist = path.resolve(__dirname, "../assets/badges");
  if (existsSync(copiedNextToDist)) {
    return copiedNextToDist;
  }
  return path.resolve(__dirname, "../../assets/badges");
}
