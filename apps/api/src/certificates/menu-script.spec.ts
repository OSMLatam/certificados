import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { securityHeaders } from "../security-headers";
import type { IdentityCountry } from "./identity-catalog";
import { chromeFromEnv } from "./public-chrome-env";
import { searchPage } from "./search-page";
import type { AppEnv } from "../config/env";

const MENU_SCRIPT_URL = "https://ac3colombia.github.io/menu/ac3-menu.js";
const MENU_ORIGIN = "https://ac3colombia.github.io";

const countries: IdentityCountry[] = [
  {
    code: "CO",
    name: "Colombia",
    types: [{ code: "CC", label: "Cédula de ciudadanía" }],
  },
];

const chromeEnv = {
  SITE_NAME: "Certificados AC3",
  SITE_FOOTER_TEXT: "Asociación de Cartografía Colaborativa de Colombia - AC3",
  SITE_LOGO_URL: "/assets/logo.svg",
  SITE_FAVICON_URL: "/assets/favicon-32.png",
  SITE_PRIMARY_COLOR: "#001487",
  SITE_ACCENT_COLOR: "#FF6B5D",
  SITE_ORG_URL: "https://www.ac3.org.co",
  SITE_ABOUT_TEXT: "",
  BADGES_ENABLED: false,
  INSTANCE: "ac3",
  SOFTWARE_CREDIT_ENABLED: true,
  SOFTWARE_NAME: "certificados",
  SOFTWARE_REPO_URL: "https://github.com/OSMLatam/certificados",
  SOFTWARE_CREDIT_TEXT: "",
  MENU_SCRIPT_URL: "",
} as AppEnv;

function cspHeader(menuScriptUrl = ""): string {
  const headers = new Map<string, string>();
  const response = {
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    removeHeader(name: string) {
      headers.delete(name.toLowerCase());
    },
  };
  securityHeaders(menuScriptUrl)({} as never, response as never, () => undefined);
  assert.equal(headers.has("content-security-policy"), false);
  return String(headers.get("content-security-policy-report-only"));
}

describe("menu script", () => {
  it("loads the configured script on the home page and allows its origin in the report-only CSP", () => {
    const html = searchPage(chromeFromEnv({ ...chromeEnv, MENU_SCRIPT_URL }), "", countries);
    assert.match(html, /<script src="https:\/\/ac3colombia\.github\.io\/menu\/ac3-menu\.js" defer><\/script>\s*<\/body>/);
    const policy = cspHeader(MENU_SCRIPT_URL);
    assert.match(policy, /script-src[^;]*https:\/\/ac3colombia\.github\.io/);
    assert.match(policy, /connect-src[^;]*'self'[^;]*https:\/\/ac3colombia\.github\.io/);
    assert.match(policy, /default-src 'self'/);
    assert.equal(policy.includes(MENU_ORIGIN), true);
  });

  it("leaves the home page and the report-only CSP unchanged when MENU_SCRIPT_URL is empty", () => {
    const html = searchPage(chromeFromEnv(chromeEnv), "", countries);
    assert.equal(html.includes(MENU_SCRIPT_URL), false);
    assert.equal(html.includes("ac3-menu.js"), false);
    const policy = cspHeader();
    assert.match(policy, /default-src 'self'/);
    assert.match(policy, /script-src 'self'/);
    assert.equal(policy.includes(MENU_ORIGIN), false);
    assert.equal(policy.includes("connect-src"), false);
  });

  it("escapes the script URL as an HTML attribute", () => {
    const html = searchPage(
      chromeFromEnv({ ...chromeEnv, MENU_SCRIPT_URL: 'https://ac3colombia.github.io/menu/ac3-menu.js?x="y"' }),
      "",
      countries,
    );
    assert.match(html, /src="https:\/\/ac3colombia\.github\.io\/menu\/ac3-menu\.js\?x=&quot;y&quot;"/);
    assert.equal(html.includes('src="https://ac3colombia.github.io/menu/ac3-menu.js?x="y""'), false);
  });
});
