import { pngSize } from "../templates/image-file";
import { badgeImageUrl } from "./default-badge";

export const MAX_BADGE_IMAGE_BYTES = 1024 * 1024;
const MIN_SIDE = 256;
const MAX_SIDE = 2048;

const SVG_REJECTED =
  "El SVG tiene elementos no permitidos (scripts o enlaces externos). Expórtalo como SVG simple o súbelo en PNG.";

export type BadgeImageFile = {
  extension: "png" | "svg";
  mimeType: "image/png" | "image/svg+xml";
};

export type BadgeImageSource = "class" | "event" | "instance" | "logo" | "default";

const STORAGE_KEY = /^badge-images\/[a-f0-9]{64}\.(png|svg)$/;

export function inspectBadgeImage(bytes: Buffer): { ok: true; file: BadgeImageFile } | { ok: false; message: string } {
  if (bytes.length === 0) {
    return { ok: false, message: "El archivo está vacío." };
  }
  if (bytes.length > MAX_BADGE_IMAGE_BYTES) {
    return { ok: false, message: "La imagen supera 1 MB." };
  }
  const png = pngSize(bytes);
  if (png) {
    if (png.width !== png.height) {
      return { ok: false, message: "La imagen tiene que ser cuadrada." };
    }
    if (png.width < MIN_SIDE || png.width > MAX_SIDE) {
      return { ok: false, message: "La imagen tiene que medir entre 256 y 2048 px por lado." };
    }
    return { ok: true, file: { extension: "png", mimeType: "image/png" } };
  }
  return inspectSvg(bytes);
}

export function badgeImageStorageKey(sha256: string, extension: "png" | "svg"): string {
  return `badge-images/${sha256}.${extension}`;
}

export function isBadgeImageKey(key: string | null | undefined): key is string {
  return typeof key === "string" && STORAGE_KEY.test(key);
}

export function badgeImagePublicUrl(baseUrl: string, storageKey: string): string {
  const name = storageKey.slice("badge-images/".length);
  return `${baseUrl.replace(/\/$/, "")}/badges/images/${name}`;
}

/** Class, then the event, then the instance, then SITE_LOGO_URL, then the built-in SVG. */
export function resolveBadgeImage(input: {
  baseUrl: string;
  siteLogoUrl: string;
  classKey?: string | null;
  eventKey?: string | null;
  issuerKey?: string | null;
}): { url: string; source: BadgeImageSource } {
  if (isBadgeImageKey(input.classKey)) {
    return { url: badgeImagePublicUrl(input.baseUrl, input.classKey), source: "class" };
  }
  if (isBadgeImageKey(input.eventKey)) {
    return { url: badgeImagePublicUrl(input.baseUrl, input.eventKey), source: "event" };
  }
  if (isBadgeImageKey(input.issuerKey)) {
    return { url: badgeImagePublicUrl(input.baseUrl, input.issuerKey), source: "instance" };
  }
  const logo = input.siteLogoUrl.trim();
  if (logo) {
    return { url: logo, source: "logo" };
  }
  return { url: badgeImageUrl(input.baseUrl, ""), source: "default" };
}

export function badgeImageHeaders(extension: "png" | "svg"): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": extension === "png" ? "image/png" : "image/svg+xml; charset=utf-8",
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  };
  if (extension === "svg") {
    headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'";
  }
  return headers;
}

export function badgeImageName(hash: string, extension: string): string | null {
  if (!/^[a-f0-9]{64}$/.test(hash) || (extension !== "png" && extension !== "svg")) {
    return null;
  }
  return `${hash}.${extension}`;
}

function inspectSvg(bytes: Buffer): { ok: true; file: BadgeImageFile } | { ok: false; message: string } {
  const text = bytes.toString("utf8");
  if (text.includes("\u0000") || !/<\s*svg[\s>]/i.test(text)) {
    return { ok: false, message: "La imagen tiene que ser PNG o SVG." };
  }
  if (svgForbidden(text)) {
    return { ok: false, message: SVG_REJECTED };
  }
  return { ok: true, file: { extension: "svg", mimeType: "image/svg+xml" } };
}

function svgForbidden(text: string): boolean {
  if (/<!doctype|<!entity/i.test(text)) {
    return true;
  }
  if (/<\s*(script|foreignobject|iframe|embed|object)\b/i.test(text)) {
    return true;
  }
  if (/(^|[^a-z])on[a-z]+\s*=/i.test(text)) {
    return true;
  }
  if (/href\s*=/i.test(text) && !referencesAllowed(text, /(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    return true;
  }
  if (/url\s*\(/i.test(text) && !referencesAllowed(text, /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)) {
    return true;
  }
  return false;
}

function referencesAllowed(text: string, pattern: RegExp): boolean {
  const matches = [...text.matchAll(pattern)];
  if (matches.length === 0) {
    return false;
  }
  return matches.every((match) => allowedReference(match[1] ?? match[2] ?? match[3] ?? ""));
}

function allowedReference(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.startsWith("#") && !trimmed.includes(":") && !/[\s<>]/.test(trimmed)) {
    return true;
  }
  return /^data:image\/(?:png|jpe?g)(?:[;,])/i.test(trimmed);
}
