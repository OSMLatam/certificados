import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { linkCodeLogoPath, linkCodeMail } from "./link-code-mail";

describe("link code mail", () => {
  it("puts the code alone, in the subject, and links back to the account page", () => {
    const logoPath = linkCodeLogoPath();
    assert.ok(logoPath);
    const message = linkCodeMail({
      code: "158799",
      siteName: "Certificados OSM Latam",
      pageUrl: "https://certificados.osm.lat/me",
      primary: "#0b3d0b",
      accent: "#7ebc6f",
      showAccent: true,
      logoPath,
    });
    assert.equal(message.subject, "158799 es tu código para Certificados OSM Latam");
    assert.match(message.text, /^158799$/m);
    assert.match(message.text, /Continúa en https:\/\/certificados\.osm\.lat\/me/);
    assert.match(message.html, /text-align:center[^>]*>158799</);
    assert.match(message.html, /href="https:\/\/certificados\.osm\.lat\/me"/);
    assert.match(message.html, /background:#0b3d0b/);
    assert.match(message.html, /background:#7ebc6f/);
    assert.equal(message.attachments[0]?.cid, "link-code-logo");
  });
});
