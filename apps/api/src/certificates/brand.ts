const PAGE_BACKGROUND = "#f4f7f4";
const WHITE = "#ffffff";
const FALLBACK_PRIMARY = "#0b3d0b";

export type BrandColors = {
  primary: string;
  accent: string;
  showAccent: boolean;
};

/** WCAG contrast. Buttons and links need 4.5:1; the accent stripe needs 3:1 against the primary. */
export function contrastRatio(foreground: string, background: string): number {
  const lighter = Math.max(relativeLuminance(foreground), relativeLuminance(background));
  const darker = Math.min(relativeLuminance(foreground), relativeLuminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

export function brandColors(primary: string, accent: string): BrandColors {
  const chosen = usablePrimary(primary) ? normalizeHex(primary) : FALLBACK_PRIMARY;
  const accentHex = /^#[0-9A-Fa-f]{6}$/.test(accent) ? normalizeHex(accent) : FALLBACK_PRIMARY;
  return {
    primary: chosen,
    accent: accentHex,
    showAccent: contrastRatio(accentHex, chosen) >= 3,
  };
}

export function safeBrandUrl(value: string): string | null {
  if (value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\")) {
    return value;
  }
  if (/^https?:\/\//.test(value)) {
    return value;
  }
  return null;
}

/** The 16px and 180px files sit next to favicon-32.png. A query string is kept on every size. */
export function iconLinks(faviconUrl: string): string {
  const href = safeBrandUrl(faviconUrl);
  if (!href) {
    return "";
  }
  const { path, query } = splitBrandQuery(href);
  const links = [`<link rel="icon" type="image/png" sizes="32x32" href="${escapeAttr(path + query)}">`];
  if (path.endsWith("favicon-32.png")) {
    const directory = path.slice(0, -"favicon-32.png".length);
    links.unshift(`<link rel="icon" type="image/png" sizes="16x16" href="${escapeAttr(`${directory}favicon-16.png${query}`)}">`);
    links.push(`<link rel="apple-touch-icon" sizes="180x180" href="${escapeAttr(`${directory}favicon-180.png${query}`)}">`);
  }
  return links.join("\n");
}

export function touchIconUrl(faviconUrl: string): string {
  const href = safeBrandUrl(faviconUrl);
  if (!href) {
    return "";
  }
  const { path, query } = splitBrandQuery(href);
  if (!path.endsWith("favicon-32.png")) {
    return "";
  }
  return `${path.slice(0, -"favicon-32.png".length)}favicon-180.png${query}`;
}

function splitBrandQuery(href: string): { path: string; query: string } {
  const mark = href.indexOf("?");
  if (mark === -1) {
    return { path: href, query: "" };
  }
  return { path: href.slice(0, mark), query: href.slice(mark) };
}

function usablePrimary(color: string): boolean {
  if (!/^#[0-9A-Fa-f]{6}$/.test(color)) {
    return false;
  }
  const hex = normalizeHex(color);
  return contrastRatio(hex, PAGE_BACKGROUND) >= 4.5 && contrastRatio(WHITE, hex) >= 4.5 && contrastRatio(hex, WHITE) >= 3;
}

function normalizeHex(color: string): string {
  return `#${color.slice(1).toLowerCase()}`;
}

function relativeLuminance(color: string): number {
  const red = channel(color.slice(1, 3));
  const green = channel(color.slice(3, 5));
  const blue = channel(color.slice(5, 7));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function channel(hex: string): number {
  const value = Number.parseInt(hex, 16) / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}
