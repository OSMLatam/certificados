import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aboutMain, publicDocument, softwareCredit, type PublicChrome } from "./public-chrome";

const chrome: PublicChrome = {
  siteName: "Certificados OSM Latam",
  footerText: "Comunidad OpenStreetMap Latam",
  creditEnabled: true,
  softwareName: "certificados",
  softwareRepoUrl: "https://github.com/OSMLatam/certificados",
  creditText: "",
};

describe("public chrome", () => {
  it("credits the software and says this site is an independent deployment", () => {
    const about = publicDocument({ title: "Acerca de", chrome, main: aboutMain(chrome) });
    assert.match(about, /despliegue independiente/);
    assert.match(about, /licencia MIT/);
    assert.match(about, /https:\/\/github.com\/OSMLatam\/certificados/);
    assert.match(about, /Saltar al contenido/);
    assert.match(softwareCredit(chrome), /Software libre — <a href="https:\/\/github.com\/OSMLatam\/certificados">certificados<\/a> \(MIT\)/);
    assert.equal(softwareCredit({ ...chrome, creditEnabled: false }), "");
  });

  it("shows the instance sentence, the logo and no OSM links", () => {
    const ac3 = {
      ...chrome,
      siteName: "Certificados AC3",
      aboutText: "Certificados AC3 es el sistema de la Asociación.",
      logoUrl: "/assets/logo.svg",
      faviconUrl: "/assets/favicon-32.png",
      primaryColor: "#001487",
      accentColor: "#FF6B5D",
      osmPublic: false,
      badgesEnabled: false,
    };
    const html = publicDocument({ title: "Acerca de", chrome: ac3, main: aboutMain(ac3) });
    assert.match(html, /Certificados AC3 es el sistema de la Asociación\./);
    assert.match(html, /alt="Certificados AC3"/);
    assert.match(html, /src="\/assets\/logo\.svg"/);
    assert.match(html, /href="\/assets\/favicon-32\.png"/);
    assert.match(html, /--primary: #001487/);
    assert.match(html, /class="brand-rule"/);
    assert.equal(html.includes('href="/osm"'), false);
    assert.equal(html.includes('href="/me"'), false);
    assert.equal(html.includes("despliegue independiente"), false);
  });
});
