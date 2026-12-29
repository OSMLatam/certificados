import { brandColors, iconLinks, safeBrandUrl } from "./brand";

export type PublicChrome = {
  siteName: string;
  footerText: string;
  creditEnabled: boolean;
  softwareName: string;
  softwareRepoUrl: string;
  creditText: string;
  logoUrl?: string;
  faviconUrl?: string;
  primaryColor?: string;
  accentColor?: string;
  orgUrl?: string;
  aboutText?: string;
  badgesEnabled?: boolean;
  osmPublic?: boolean;
  menuScriptUrl?: string;
};

export function publicDocument(options: { title: string; chrome: PublicChrome; main: string; script?: string; head?: string }): string {
  const script = options.script ? `<script>\n${options.script}\n</script>` : "";
  const menuScript = menuScriptTag(options.chrome.menuScriptUrl);
  const colors = brandColors(options.chrome.primaryColor ?? "#0b3d0b", options.chrome.accentColor ?? "#7ebc6f");
  const head = `${iconLinks(options.chrome.faviconUrl ?? "")}\n${options.head ?? ""}`;
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noai, noimageai">
<title>${escapeHtml(options.title)}</title>
${head}
<style>
  :root { --primary: ${colors.primary}; --accent: ${colors.accent}; }
  body { margin: 0; font-family: "Liberation Sans", "Noto Sans", sans-serif; background: #f4f7f4; color: #1a1a1a; }
  main, footer { max-width: 40rem; margin: 0 auto; padding: 2rem 1.25rem; }
  footer { padding-top: 0; }
  h1 { font-size: 1.6rem; }
  p, li, label, legend { line-height: 1.5; }
  form { display: grid; gap: 0.75rem; margin: 1.5rem 0; }
  fieldset { border: 1px solid #5c6b5c; margin: 0; padding: 0.75rem; }
  label { display: block; font-weight: 700; }
  input, select { font: inherit; width: 100%; max-width: 22rem; padding: 0.4rem; box-sizing: border-box; }
  input:disabled, select:disabled { background: #e4e8e4; color: #6a736a; cursor: not-allowed; }
  button { font: inherit; background: var(--primary); color: #fff; border: 0; border-radius: 4px; padding: 0.5rem 0.9rem; cursor: pointer; }
  button.switch { display: inline-block; width: auto; margin-top: 0.35rem; padding: 0; background: transparent; color: var(--primary); text-decoration: underline; border-radius: 0; }
  a { color: var(--primary); }
  a:focus, button:focus, input:focus, select:focus { outline: 3px solid var(--primary); outline-offset: 2px; }
  .brand { background: var(--primary); padding: 0.75rem 1.25rem 0; }
  .brand img { display: block; max-height: 4rem; width: auto; background: #fff; padding: 0.35rem 0.55rem; }
  .brand-rule { display: block; height: 4px; margin-top: 0.75rem; background: var(--accent); }
  .skip { position: absolute; left: -999px; top: 0; background: #fff; color: #1a1a1a; padding: 0.4rem 0.6rem; }
  .skip:focus { left: 1rem; top: 1rem; }
  nav a { margin-right: 1rem; }
  ul { padding-left: 1.1rem; }
  li { margin: 0.8rem 0; }
  .status { min-height: 1.4rem; }
  dl { display: grid; grid-template-columns: 11rem 1fr; gap: 0.4rem 1rem; }
  dt { font-weight: 700; }
  dd { margin: 0; }
  code { font-family: ui-monospace, monospace; word-break: break-all; }
</style>
</head>
<body>
<a class="skip" href="#contenido">Saltar al contenido</a>
${publicHeader(options.chrome, colors.showAccent)}
<main id="contenido">
${options.main}
</main>
${publicFooter(options.chrome)}
${script}${menuScript ? `\n${menuScript}` : ""}
</body>
</html>`;
}

export function publicFooter(chrome: PublicChrome): string {
  const organization = organizationLine(chrome);
  const osmLinks =
    chrome.osmPublic === false
      ? ""
      : `
    <a href="/osm">Insignias OSM</a>
    <a href="/me">Mi cuenta</a>`;
  return `<footer>
  <p>${escapeHtml(chrome.siteName)}</p>
  ${organization}
  <nav aria-label="Sitio">
    <a href="/">Buscar certificados</a>${osmLinks}
    <a href="/privacy">Datos personales</a>
    <a href="/about">Acerca de</a>
    <a href="/help">Ayuda</a>
    <a href="/status">Estado</a>
  </nav>
  ${softwareCredit(chrome)}
</footer>`;
}

function publicHeader(chrome: PublicChrome, showAccent: boolean): string {
  const logo = safeBrandUrl(chrome.logoUrl ?? "");
  if (!logo) {
    return "";
  }
  const rule = showAccent ? `<span class="brand-rule" aria-hidden="true"></span>` : "";
  return `<header class="brand"><img src="${escapeHtml(logo)}" alt="${escapeHtml(chrome.siteName)}">${rule}</header>`;
}

function organizationLine(chrome: PublicChrome): string {
  if (!chrome.footerText) {
    return "";
  }
  const href = safeBrandUrl(chrome.orgUrl ?? "");
  const text = escapeHtml(chrome.footerText);
  return href ? `<p><a href="${escapeHtml(href)}">${text}</a></p>` : `<p>${text}</p>`;
}

export function softwareCredit(chrome: PublicChrome): string {
  if (!chrome.creditEnabled) {
    return "";
  }
  const href = safeHttpUrl(chrome.softwareRepoUrl);
  if (chrome.creditText.trim()) {
    const link = href ? ` <a href="${escapeHtml(href)}">Código fuente</a>` : "";
    return `<p>${escapeHtml(chrome.creditText)}${link}</p>`;
  }
  const name = escapeHtml(chrome.softwareName);
  const linked = href ? `<a href="${escapeHtml(href)}">${name}</a>` : name;
  return `<p>Software libre — ${linked} (MIT)</p>`;
}

export function aboutMain(chrome: PublicChrome): string {
  const href = safeHttpUrl(chrome.softwareRepoUrl);
  const repo = href
    ? `<a href="${escapeHtml(href)}">${escapeHtml(chrome.softwareRepoUrl)}</a>`
    : escapeHtml(chrome.softwareRepoUrl);
  const intro = chrome.aboutText?.trim()
    ? `<p>${escapeHtml(chrome.aboutText.trim())}</p>`
    : `<p>${escapeHtml(chrome.siteName)} es un despliegue independiente. Los certificados los emite esta instancia.</p>`;
  return `<h1>Acerca de</h1>
${intro}
<p>El programa se llama ${escapeHtml(chrome.softwareName)}. Su código está en ${repo} y se publica con licencia MIT.</p>`;
}

function safeHttpUrl(value: string): string | null {
  if (!/^https?:\/\//.test(value)) {
    return null;
  }
  return value;
}

function menuScriptTag(menuScriptUrl: string | undefined): string {
  const href = menuScriptUrl?.trim() ?? "";
  if (!/^https?:\/\//.test(href)) {
    return "";
  }
  return `<script src="${escapeHtml(href)}" defer></script>`;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
