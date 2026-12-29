import type { AppEnv } from "../config/env";
import type { PublicChrome } from "./public-chrome";

export function chromeFromEnv(env: AppEnv): PublicChrome {
  return {
    siteName: env.SITE_NAME,
    footerText: env.SITE_FOOTER_TEXT,
    logoUrl: env.SITE_LOGO_URL,
    faviconUrl: env.SITE_FAVICON_URL,
    primaryColor: env.SITE_PRIMARY_COLOR,
    accentColor: env.SITE_ACCENT_COLOR,
    orgUrl: env.SITE_ORG_URL.trim(),
    aboutText: env.SITE_ABOUT_TEXT,
    badgesEnabled: env.BADGES_ENABLED,
    osmPublic: env.INSTANCE === "osm_lat",
    creditEnabled: env.SOFTWARE_CREDIT_ENABLED,
    softwareName: env.SOFTWARE_NAME,
    softwareRepoUrl: env.SOFTWARE_REPO_URL,
    creditText: env.SOFTWARE_CREDIT_TEXT,
    menuScriptUrl: env.MENU_SCRIPT_URL,
  };
}
