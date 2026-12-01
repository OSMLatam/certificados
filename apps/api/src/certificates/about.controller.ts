import { Controller, Get, Header, Inject } from "@nestjs/common";
import type { AppEnv } from "../config/env";
import { ENV } from "../config/env.token";
import { brandColors, safeBrandUrl, touchIconUrl } from "./brand";
import { aboutMain, publicDocument } from "./public-chrome";
import { chromeFromEnv } from "./public-chrome-env";

@Controller()
export class AboutPageController {
  constructor(@Inject(ENV) private readonly env: AppEnv) {}

  @Get("about")
  @Header("Content-Type", "text/html; charset=utf-8")
  @Header("X-Robots-Tag", "noai, noimageai")
  page(): string {
    const chrome = chromeFromEnv(this.env);
    return publicDocument({ title: `${chrome.siteName}: acerca de`, chrome, main: aboutMain(chrome) });
  }

  @Get("public/site")
  site() {
    const colors = brandColors(this.env.SITE_PRIMARY_COLOR, this.env.SITE_ACCENT_COLOR);
    return {
      siteName: this.env.SITE_NAME,
      logoUrl: safeBrandUrl(this.env.SITE_LOGO_URL) ?? "",
      faviconUrl: safeBrandUrl(this.env.SITE_FAVICON_URL) ?? "",
      touchIconUrl: touchIconUrl(this.env.SITE_FAVICON_URL),
      primaryColor: colors.primary,
      accentColor: colors.accent,
      showAccent: colors.showAccent,
      footerText: this.env.SITE_FOOTER_TEXT,
      orgUrl: safeBrandUrl(this.env.SITE_ORG_URL.trim()) ?? "",
      badgesEnabled: this.env.BADGES_ENABLED,
      osmPublic: this.env.INSTANCE === "osm_lat",
    };
  }
}
