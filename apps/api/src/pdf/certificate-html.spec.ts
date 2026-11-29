import assert from "node:assert/strict";
import { describe, it } from "node:test";
import puppeteer from "puppeteer-core";
import { fitLayerText, minimalCertificateLayout } from "@certificados/shared";
import { renderCertificateHtml, type CertificateValues } from "./certificate-html";
import { certificateFontFaceCss } from "./font-face";

const values: CertificateValues = {
  full_name: "Ada <Lovelace>",
  document: "CC 123",
  role_label: "Asistente",
  activity_title: "",
  event_name: "SOTM",
  venue_name: "Bogotá",
  event_date: "22 de noviembre de 2026",
  certificate_slug: "abcdefghij12",
  permalink: "https://certificados.osm.lat/c/abcdefghij12",
};

describe("renderCertificateHtml", () => {
  it("escapes text and keeps the hash out of the file", () => {
    const html = renderCertificateHtml({
      layout: minimalCertificateLayout(),
      values,
      qrSvg: "<svg></svg>",
      fontFaceCss: "",
    });
    assert.match(html, /Ada &lt;Lovelace&gt;/);
    assert.equal(html.includes("Ada <Lovelace>"), false);
    assert.equal(html.includes("http:"), false);
    assert.equal(html.includes("https:"), false);
    assert.equal(html.includes("checksum"), false);
    const withLink = renderCertificateHtml({
      layout: {
        ...minimalCertificateLayout(),
        layers: [
          ...minimalCertificateLayout().layers,
          { field: "certificate_slug", x: 80, y: 180, fontFamily: "Liberation Sans", fontSize: 16, align: "left", color: "#1a1a1a" },
          { field: "permalink", x: 80, y: 220, fontFamily: "Liberation Sans", fontSize: 16, align: "left", color: "#1a1a1a" },
        ],
      },
      values,
      qrSvg: "<svg></svg>",
      fontFaceCss: "",
    });
    assert.match(withLink, /abcdefghij12/);
    assert.match(withLink, /https:\/\/certificados\.osm\.lat\/c\/abcdefghij12/);
    const withBackground = renderCertificateHtml({
      layout: minimalCertificateLayout(),
      values,
      qrSvg: "<svg></svg>",
      fontFaceCss: "",
      backgroundDataUri: "data:image/png;base64,aaaa",
    });
    assert.match(withBackground, /data:image\/png;base64,aaaa/);
    const rejected = renderCertificateHtml({
      layout: minimalCertificateLayout(),
      values,
      qrSvg: "<svg></svg>",
      fontFaceCss: "",
      backgroundDataUri: "https://example.test/fondo.png",
    });
    assert.equal(rejected.includes("example.test"), false);
  });

  it("renders a layout saved without a maximum width as one unwrapped line", () => {
    const html = renderCertificateHtml({
      layout: {
        canvas: minimalCertificateLayout().canvas,
        layers: [{ field: "activity_title", x: 80, y: 180, fontFamily: "Liberation Sans", fontSize: 16, align: "left", color: "#1a1a1a" }],
      },
      values: { ...values, activity_title: "Charla larga que no se parte" },
      qrSvg: "<svg></svg>",
      fontFaceCss: "",
    });
    assert.match(html, /style="left:13\.546666666666667mm;top:30\.48mm;font-family:'Liberation Sans';font-weight:400;font-size:2\.7093333333333334mm;color:#1a1a1a;text-align:left"/);
    assert.equal(html.includes("line-height"), false);
    assert.match(html, /Charla larga que no se parte/);
  });

  it("puts the same lines in the PDF as the editor preview, inside the maximum width", async () => {
    const title = talkTitle(154);
    const layer = {
      field: "activity_title" as const,
      x: 877,
      y: 500,
      fontFamily: "Liberation Sans" as const,
      fontSize: 30,
      align: "center" as const,
      color: "#1a1a1a",
      maxWidth: 1500,
      maxLines: 2,
      minSize: 20,
    };
    const fitted = fitLayerText(layer, title);
    const html = renderCertificateHtml({
      layout: { canvas: minimalCertificateLayout().canvas, layers: [layer] },
      values: { ...values, activity_title: title },
      qrSvg: "<svg></svg>",
      fontFaceCss: certificateFontFaceCss(),
    });
    assert.equal(html.includes(fitted.lines.join("\n")), true);
    const browser = await puppeteer.launch({
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/chromium",
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    });
    try {
      const page = await browser.newPage();
      await page.setViewport({ width: 1400, height: 1000 });
      await page.setContent(html, { waitUntil: "load", timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      const box = await page.evaluate(() => {
        const element = document.querySelector(".layer");
        if (!(element instanceof HTMLElement)) {
          return null;
        }
        return { text: element.textContent ?? "", client: element.clientWidth, scroll: element.scrollWidth };
      });
      assert.ok(box);
      assert.equal(box.text, fitted.lines.join("\n"));
      assert.equal(box.scroll <= box.client + 1, true);
      assert.equal(fitted.lines.length <= 2, true);
    } finally {
      await browser.close();
    }
  });
});

function talkTitle(length: number): string {
  const words = ["Mapeo", "colaborativo", "de", "senderos", "rurales", "y", "memoria", "del", "agua", "en", "los", "Andes", "colombianos"];
  let title = "";
  let index = 0;
  while (title.length < length) {
    const word = words[index % words.length] ?? "mapa";
    const next = title ? `${title} ${word}` : word;
    if (next.length > length) {
      const sliced = next.slice(0, length);
      return sliced.endsWith(" ") ? `${sliced.slice(0, -1)}a` : sliced;
    }
    title = next;
    index += 1;
  }
  return title;
}
