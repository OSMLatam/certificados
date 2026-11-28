import { deflateSync } from "node:zlib";

export const SHARE_IMAGE_WIDTH = 1200;
export const SHARE_IMAGE_HEIGHT = 630;

/** PNG preview for social networks. They ignore the badge SVG. */
export const SHARE_PNG = renderSharePng();

export function shareImageUrl(pageUrl: string | undefined): string | undefined {
  if (!pageUrl || !/^https?:\/\//.test(pageUrl)) {
    return undefined;
  }
  return `${new URL(pageUrl).origin}/badges/share.png`;
}

function renderSharePng(): Buffer {
  const width = SHARE_IMAGE_WIDTH;
  const height = SHARE_IMAGE_HEIGHT;
  const pixels = new Uint8Array(width * height * 3);
  fill(pixels, width, height, 11, 61, 11);
  disc(pixels, width, height, 600, 270, 168, 244, 247, 244);
  stroke(pixels, width, height, 500, 280, 575, 360, 28, 11, 61, 11);
  stroke(pixels, width, height, 575, 360, 720, 190, 28, 11, 61, 11);
  ribbon(pixels, width, height, 470, 430, 730, 430, 690, 560, 510, 560, 215, 228, 215);
  return png(pixels, width, height);
}

function fill(pixels: Uint8Array, width: number, height: number, red: number, green: number, blue: number): void {
  for (let index = 0; index < width * height; index += 1) {
    pixels[index * 3] = red;
    pixels[index * 3 + 1] = green;
    pixels[index * 3 + 2] = blue;
  }
}

function disc(
  pixels: Uint8Array,
  width: number,
  height: number,
  centerX: number,
  centerY: number,
  radius: number,
  red: number,
  green: number,
  blue: number,
): void {
  const radiusSquared = radius * radius;
  const top = Math.max(0, centerY - radius);
  const bottom = Math.min(height - 1, centerY + radius);
  const left = Math.max(0, centerX - radius);
  const right = Math.min(width - 1, centerX + radius);
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const dx = x - centerX;
      const dy = y - centerY;
      if (dx * dx + dy * dy <= radiusSquared) {
        paint(pixels, width, x, y, red, green, blue);
      }
    }
  }
}

function stroke(
  pixels: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  thickness: number,
  red: number,
  green: number,
  blue: number,
): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  const radius = Math.ceil(thickness / 2);
  for (let step = 0; step <= steps; step += 1) {
    const x = Math.round(x0 + ((x1 - x0) * step) / steps);
    const y = Math.round(y0 + ((y1 - y0) * step) / steps);
    disc(pixels, width, height, x, y, radius, red, green, blue);
  }
}

function ribbon(
  pixels: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  red: number,
  green: number,
  blue: number,
): void {
  const top = Math.min(y0, y1, y2, y3);
  const bottom = Math.max(y0, y1, y2, y3);
  const left = Math.min(x0, x1, x2, x3);
  const right = Math.max(x0, x1, x2, x3);
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      if (insideQuad(x, y, x0, y0, x1, y1, x2, y2, x3, y3)) {
        paint(pixels, width, x, y, red, green, blue);
      }
    }
  }
}

function insideQuad(
  x: number,
  y: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): boolean {
  const ab = edge(x, y, x0, y0, x1, y1);
  const bc = edge(x, y, x1, y1, x2, y2);
  const cd = edge(x, y, x2, y2, x3, y3);
  const da = edge(x, y, x3, y3, x0, y0);
  return (ab >= 0 && bc >= 0 && cd >= 0 && da >= 0) || (ab <= 0 && bc <= 0 && cd <= 0 && da <= 0);
}

function edge(x: number, y: number, x0: number, y0: number, x1: number, y1: number): number {
  return (x - x0) * (y1 - y0) - (y - y0) * (x1 - x0);
}

function paint(pixels: Uint8Array, width: number, x: number, y: number, red: number, green: number, blue: number): void {
  const index = (y * width + x) * 3;
  pixels[index] = red;
  pixels[index + 1] = green;
  pixels[index + 2] = blue;
}

function png(pixels: Uint8Array, width: number, height: number): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const start = y * (width * 3 + 1);
    raw[start] = 0;
    raw.set(pixels.subarray(y * width * 3, (y + 1) * width * 3), start + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const name = Buffer.from(type);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
