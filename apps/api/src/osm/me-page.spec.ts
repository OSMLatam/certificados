import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PublicChrome } from "../certificates/public-chrome";
import { contactConsentSentence } from "../privacy/contact-consent";
import { mePage } from "./public-pages";

const chrome: PublicChrome = {
  siteName: "Certificados",
  footerText: "Comunidad OpenStreetMap Latam",
  creditEnabled: false,
  softwareName: "certificados",
  softwareRepoUrl: "https://github.com/OSMLatam/certificados",
  creditText: "",
};

describe("mapper account page", () => {
  it("offers contact permission unchecked, using the instance community name", () => {
    const html = mePage(chrome, "", "Comunidad OpenStreetMap Latam");
    const box = html.slice(html.indexOf('id="acepta-contacto"'), html.indexOf('id="acepta-contacto"') + 80);
    assert.equal(box.includes("checked"), false);
    assert.match(html, /<input id="acepta-contacto"[^>]*type="checkbox">/);
    assert.equal(html.includes(contactConsentSentence("Comunidad OpenStreetMap Latam")), true);
    assert.equal(html.includes("Enviar código"), true);
    assert.equal(html.includes("Ley "), false);
  });
});
