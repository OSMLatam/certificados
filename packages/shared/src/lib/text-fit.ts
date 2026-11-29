import { LIBERATION_SANS_BOLD, LIBERATION_SANS_REGULAR } from "./liberation-metrics";
import { decodeTrueType, type TrueTypeFace } from "./truetype";

const regular = decodeTrueType(LIBERATION_SANS_REGULAR);
const bold = decodeTrueType(LIBERATION_SANS_BOLD);

export const TEXT_WRAP_DEFAULTS = {
  activity_title: { maxWidth: 1500, maxLines: 2, minSize: 20 },
  full_name: { maxWidth: 1500, maxLines: 1, minSize: 32 },
} as const;

export type FittedText = {
  lines: string[];
  fontSize: number;
  lineHeight: number;
};

type Measure = (text: string, fontSize: number) => number;

/** Width of a string in canvas pixels, using the Liberation Sans files Puppeteer embeds. */
export function measureCertificateText(fontFamily: string, text: string, fontSize: number): number {
  return faceFor(fontFamily).measure(text, fontSize);
}

export function fitText(input: {
  text: string;
  fontSize: number;
  maxWidth?: number;
  maxLines?: number;
  minSize?: number;
  fontFamily?: string;
}): FittedText {
  const face = faceFor(input.fontFamily ?? "Liberation Sans");
  const lineHeight = face.lineHeight;
  if (input.maxWidth === undefined) {
    return { lines: [input.text], fontSize: input.fontSize, lineHeight };
  }
  const maxLines = input.maxLines ?? 1;
  const floor = Math.min(input.fontSize, input.minSize ?? input.fontSize);
  const measure = (text: string, fontSize: number) => face.measure(text, fontSize);
  for (let size = input.fontSize; size > floor; size -= 1) {
    const wrapped = wrapWords(input.text, size, input.maxWidth, maxLines, measure);
    if (wrapped) {
      return { lines: wrapped, fontSize: size, lineHeight };
    }
  }
  const fitted = wrapWords(input.text, floor, input.maxWidth, maxLines, measure);
  if (fitted) {
    return { lines: fitted, fontSize: floor, lineHeight };
  }
  return { lines: ellipsize(input.text, floor, input.maxWidth, maxLines, measure), fontSize: floor, lineHeight };
}

export function fitLayerText(
  layer: { fontFamily: string; fontSize: number; maxWidth?: number; maxLines?: number; minSize?: number },
  text: string,
): FittedText {
  return fitText({
    text,
    fontFamily: layer.fontFamily,
    fontSize: layer.fontSize,
    maxWidth: layer.maxWidth,
    maxLines: layer.maxLines,
    minSize: layer.minSize,
  });
}

function faceFor(fontFamily: string): TrueTypeFace {
  return fontFamily.endsWith("Bold") ? bold : regular;
}

function wrapWords(text: string, fontSize: number, maxWidth: number, maxLines: number, measure: Measure): string[] | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return [""];
  }
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (!current || measure(word, fontSize) > maxWidth) {
      return null;
    }
    lines.push(current);
    if (lines.length === maxLines) {
      return null;
    }
    current = word;
  }
  if (!current) {
    return lines;
  }
  if (lines.length === maxLines) {
    return null;
  }
  lines.push(current);
  return lines;
}

function ellipsize(text: string, fontSize: number, maxWidth: number, maxLines: number, measure: Measure): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || maxLines < 1) {
    return [""];
  }
  const lines: string[] = [];
  let index = 0;
  while (lines.length < maxLines - 1 && index < words.length) {
    let line = "";
    while (index < words.length) {
      const candidate = line ? `${line} ${words[index]}` : words[index]!;
      if (measure(candidate, fontSize) <= maxWidth) {
        line = candidate;
        index += 1;
        continue;
      }
      break;
    }
    if (!line) {
      lines.push(truncate(words[index] ?? "", fontSize, maxWidth, measure));
      index += 1;
      continue;
    }
    lines.push(line);
  }
  if (lines.length < maxLines) {
    lines.push(truncate(words.slice(index).join(" "), fontSize, maxWidth, measure));
  }
  return lines.slice(0, maxLines);
}

function truncate(value: string, fontSize: number, maxWidth: number, measure: Measure): string {
  if (measure(value, fontSize) <= maxWidth) {
    return value;
  }
  const ellipsis = "…";
  let low = 0;
  let high = value.length;
  let best = ellipsis;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = `${value.slice(0, mid).trimEnd()}${ellipsis}`;
    if (measure(candidate, fontSize) <= maxWidth) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return measure(best, fontSize) <= maxWidth ? best : ellipsis;
}
