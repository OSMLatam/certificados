export type TrueTypeFace = {
  unitsPerEm: number;
  lineHeight: number;
  measure(text: string, fontSize: number): number;
};

type FaceData = {
  unitsPerEm: number;
  ascent: number;
  descent: number;
  lineGap: number;
  notdef: number;
  glyphs: Map<number, { id: number; advance: number }>;
  kerning: Map<number, number>;
};

/** Advance widths and the legacy kern table. Chromium lays Liberation Sans out to the same pixel. */
export function readTrueType(bytes: Uint8Array): TrueTypeFace {
  return faceFrom(parseTrueType(bytes));
}

export function encodeTrueType(bytes: Uint8Array): string {
  const face = parseTrueType(bytes);
  const glyphs = [...face.glyphs.entries()].sort((left, right) => left[0] - right[0]);
  const kerning = [...face.kerning.entries()].sort((left, right) => left[0] - right[0]);
  const payload = new Uint8Array(12 + glyphs.length * 6 + 2 + kerning.length * 6);
  const view = new DataView(payload.buffer);
  view.setUint16(0, face.unitsPerEm);
  view.setInt16(2, face.ascent);
  view.setInt16(4, face.descent);
  view.setInt16(6, face.lineGap);
  view.setUint16(8, face.notdef);
  view.setUint16(10, glyphs.length);
  let offset = 12;
  for (const [code, glyph] of glyphs) {
    if (code > 0xffff) {
      throw new Error(`Code point ${code} does not fit the metrics table.`);
    }
    view.setUint16(offset, code);
    view.setUint16(offset + 2, glyph.id);
    view.setUint16(offset + 4, glyph.advance);
    offset += 6;
  }
  view.setUint16(offset, kerning.length);
  offset += 2;
  for (const [key, value] of kerning) {
    view.setUint16(offset, Math.floor(key / 65536));
    view.setUint16(offset + 2, key % 65536);
    view.setInt16(offset + 4, value);
    offset += 6;
  }
  return bytesToBase64(payload);
}

export function decodeTrueType(payload: string): TrueTypeFace {
  const bytes = base64ToBytes(payload);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const glyphs = new Map<number, { id: number; advance: number }>();
  const count = view.getUint16(10);
  let offset = 12;
  for (let index = 0; index < count; index += 1) {
    glyphs.set(view.getUint16(offset), { id: view.getUint16(offset + 2), advance: view.getUint16(offset + 4) });
    offset += 6;
  }
  const kerning = new Map<number, number>();
  const kernCount = view.getUint16(offset);
  offset += 2;
  for (let index = 0; index < kernCount; index += 1) {
    kerning.set(view.getUint16(offset) * 65536 + view.getUint16(offset + 2), view.getInt16(offset + 4));
    offset += 6;
  }
  return faceFrom({
    unitsPerEm: view.getUint16(0),
    ascent: view.getInt16(2),
    descent: view.getInt16(4),
    lineGap: view.getInt16(6),
    notdef: view.getUint16(8),
    glyphs,
    kerning,
  });
}

function faceFrom(face: FaceData): TrueTypeFace {
  return {
    unitsPerEm: face.unitsPerEm,
    lineHeight: (face.ascent - face.descent + face.lineGap) / face.unitsPerEm,
    measure(text, fontSize) {
      let width = 0;
      let previous = 0;
      for (const character of text) {
        const code = character.codePointAt(0) ?? 0;
        const glyph = face.glyphs.get(code);
        const id = glyph?.id ?? 0;
        const advance = glyph?.advance ?? face.notdef;
        width += advance + (previous ? face.kerning.get(previous * 65536 + id) ?? 0 : 0);
        previous = id;
      }
      return (width * fontSize) / face.unitsPerEm;
    },
  };
}

function parseTrueType(bytes: Uint8Array): FaceData {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = new Map<string, number>();
  const numTables = view.getUint16(4);
  for (let index = 0; index < numTables; index += 1) {
    const offset = 12 + index * 16;
    const tag = String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!);
    tables.set(tag, view.getUint32(offset + 8));
  }
  const head = required(tables, "head");
  const hhea = required(tables, "hhea");
  const hmtx = required(tables, "hmtx");
  const advances: number[] = [];
  const numberOfHMetrics = view.getUint16(hhea + 34);
  for (let index = 0; index < numberOfHMetrics; index += 1) {
    advances.push(view.getUint16(hmtx + index * 4));
  }
  const glyphs = new Map<number, { id: number; advance: number }>();
  for (const [code, id] of cmapGlyphs(view, required(tables, "cmap"))) {
    glyphs.set(code, { id, advance: advances[Math.min(id, advances.length - 1)] ?? 0 });
  }
  return {
    unitsPerEm: view.getUint16(head + 18),
    ascent: view.getInt16(hhea + 4),
    descent: view.getInt16(hhea + 6),
    lineGap: view.getInt16(hhea + 8),
    notdef: advances[0] ?? 0,
    glyphs,
    kerning: kernPairs(view, tables.get("kern")),
  };
}

function cmapGlyphs(view: DataView, cmap: number): Map<number, number> {
  const encodings = view.getUint16(cmap + 2);
  let subtable = 0;
  for (let index = 0; index < encodings; index += 1) {
    const record = cmap + 4 + index * 8;
    const platform = view.getUint16(record);
    const encoding = view.getUint16(record + 2);
    if (platform === 3 && (encoding === 1 || encoding === 10)) {
      subtable = cmap + view.getUint32(record + 4);
    }
  }
  if (view.getUint16(subtable) !== 4) {
    throw new Error("Unsupported cmap format.");
  }
  const segCount = view.getUint16(subtable + 6) / 2;
  const endOffset = subtable + 14;
  const startOffset = endOffset + segCount * 2 + 2;
  const deltaOffset = startOffset + segCount * 2;
  const rangeOffset = deltaOffset + segCount * 2;
  const glyphs = new Map<number, number>();
  for (let index = 0; index < segCount; index += 1) {
    const end = view.getUint16(endOffset + index * 2);
    const start = view.getUint16(startOffset + index * 2);
    const delta = view.getInt16(deltaOffset + index * 2);
    const range = view.getUint16(rangeOffset + index * 2);
    for (let code = start; code <= end && code !== 0xffff; code += 1) {
      let glyph = 0;
      if (range === 0) {
        glyph = (code + delta) & 0xffff;
      } else {
        glyph = view.getUint16(rangeOffset + index * 2 + range + (code - start) * 2);
        if (glyph !== 0) {
          glyph = (glyph + delta) & 0xffff;
        }
      }
      glyphs.set(code, glyph);
    }
  }
  return glyphs;
}

function kernPairs(view: DataView, kern: number | undefined): Map<number, number> {
  const pairs = new Map<number, number>();
  if (kern === undefined || view.getUint16(kern + 2) < 1) {
    return pairs;
  }
  const count = view.getUint16(kern + 10);
  let offset = kern + 18;
  for (let index = 0; index < count; index += 1) {
    pairs.set(view.getUint16(offset) * 65536 + view.getUint16(offset + 2), view.getInt16(offset + 4));
    offset += 6;
  }
  return pairs;
}

function required(tables: Map<string, number>, tag: string): number {
  const offset = tables.get(tag);
  if (offset === undefined) {
    throw new Error(`Font is missing ${tag}.`);
  }
  return offset;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(payload: string): Uint8Array {
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
