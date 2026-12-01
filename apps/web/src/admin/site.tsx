import { useEffect, useState } from "react";

export type PublicSite = {
  siteName: string;
  logoUrl: string;
  faviconUrl: string;
  touchIconUrl: string;
  primaryColor: string;
  accentColor: string;
  showAccent: boolean;
};

let pending: Promise<PublicSite | null> | null = null;

export function loadSite(): Promise<PublicSite | null> {
  if (!pending) {
    pending = fetch("/api/v1/public/site")
      .then(async (response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        if (!isSite(body)) {
          return null;
        }
        applySite(body);
        return body;
      })
      .catch(() => null);
  }
  return pending;
}

export function BrandHeader() {
  const [site, setSite] = useState<PublicSite | null>(null);
  useEffect(() => {
    void loadSite().then(setSite);
  }, []);
  if (!site?.logoUrl) {
    return null;
  }
  return (
    <header className="brand-header">
      <img src={site.logoUrl} alt={site.siteName} />
      {site.showAccent ? <span className="brand-rule" aria-hidden="true" /> : null}
    </header>
  );
}

function applySite(site: PublicSite): void {
  const root = document.documentElement;
  root.style.setProperty("--site-primary", site.primaryColor);
  if (site.showAccent) {
    root.style.setProperty("--site-accent", site.accentColor);
  }
  setIcon("icon", site.faviconUrl);
  setIcon("apple-touch-icon", site.touchIconUrl);
}

function setIcon(rel: string, href: string): void {
  if (!href) {
    return;
  }
  let link = document.querySelector<HTMLLinkElement>(`link[rel='${rel}']`);
  if (!link) {
    link = document.createElement("link");
    link.rel = rel;
    document.head.append(link);
  }
  link.href = href;
}

function isSite(value: unknown): value is PublicSite {
  if (!value || typeof value !== "object") {
    return false;
  }
  const site = value as Partial<PublicSite>;
  return typeof site.siteName === "string" && typeof site.primaryColor === "string" && typeof site.logoUrl === "string";
}
