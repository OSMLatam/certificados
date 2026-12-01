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

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const NOT_AN_IMAGE = "La imagen tiene que ser PNG o SVG.";

/**
 * Express does not parse multipart bodies. The panel sends the file itself as
 * the request body. A client that posts multipart/form-data leaves the boundary
 * and the Content-Disposition header in front of the bytes, so pull the file
 * part out before the image is checked.
 */
export function badgeUploadBytes(
  contentType: string | undefined,
  body: Buffer,
): { ok: true; buffer: Buffer } | { ok: false; message: string } {
  if (!/multipart\/form-data/i.test(contentType ?? "")) {
    return { ok: true, buffer: body };
  }
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? "");
  const boundary = (match?.[1] ?? match?.[2])?.trim();
  if (!boundary) {
    return { ok: false, message: "No se pudo leer el archivo. Envía el PNG o el SVG como cuerpo de la petición." };
  }
  const source = body.toString("latin1");
  for (const part of source.split(`--${boundary}`)) {
    if (part.startsWith("--") || part.trim().length === 0) {
      continue;
    }
    let chunk = part.startsWith("\r\n") ? part.slice(2) : part.startsWith("\n") ? part.slice(1) : part;
    if (chunk.endsWith("\r\n")) {
      chunk = chunk.slice(0, -2);
    } else if (chunk.endsWith("\n")) {
      chunk = chunk.slice(0, -1);
    }
    const splitAt = chunk.indexOf("\r\n\r\n") >= 0 ? chunk.indexOf("\r\n\r\n") : chunk.indexOf("\n\n");
    if (splitAt < 0 || !/content-disposition:/i.test(chunk.slice(0, splitAt))) {
      continue;
    }
    const headerLength = chunk.indexOf("\r\n\r\n") === splitAt ? 4 : 2;
    return { ok: true, buffer: Buffer.from(chunk.slice(splitAt + headerLength), "latin1") };
  }
  return { ok: false, message: "No se pudo leer el archivo. Envía el PNG o el SVG como cuerpo de la petición." };
}

export function inspectBadgeImage(bytes: Buffer): { ok: true; file: BadgeImageFile } | { ok: false; message: string } {
  if (bytes.length === 0) {
    return { ok: false, message: "El archivo está vacío." };
  }
  if (bytes.length > MAX_BADGE_IMAGE_BYTES) {
    return { ok: false, message: "La imagen supera 1 MB." };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ok: false, message: NOT_AN_IMAGE };
  }
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    const png = pngSize(bytes);
    if (!png) {
      return { ok: false, message: NOT_AN_IMAGE };
    }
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
  const text = svgMarkup(bytes);
  if (!text) {
    return { ok: false, message: NOT_AN_IMAGE };
  }
  if (text.includes("\u0000") || svgForbidden(text) || !svgCloses(text)) {
    return { ok: false, message: text.includes("\u0000") || !svgCloses(text) ? "El SVG no se pudo leer." : SVG_REJECTED };
  }
  return { ok: true, file: { extension: "svg", mimeType: "image/svg+xml" } };
}

/** The markup must start, after a BOM or spaces, with an XML declaration or the svg root. */
function svgMarkup(bytes: Buffer): string | null {
  let text = bytes.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  text = text.trimStart();
  if (text.startsWith("<?xml")) {
    const end = text.indexOf("?>");
    if (end < 0) {
      return null;
    }
    text = text.slice(end + 2).trimStart();
  }
  if (!/^<svg[\s>/]/i.test(text)) {
    return null;
  }
  return text;
}

function svgCloses(text: string): boolean {
  return /<\/svg\s*>/i.test(text) || /^<svg\b[^>]*\/>/i.test(text);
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
