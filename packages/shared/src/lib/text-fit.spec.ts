import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { minimalCertificateLayout, parseCertificateLayout } from "./layout";
import { fitLayerText, fitText, measureCertificateText } from "./text-fit";
import { readTrueType } from "./truetype";

const fonts = path.resolve(__dirname, "../../../../apps/api/assets/fonts");

describe("fitText", () => {
  it("keeps a 154 character title inside 1500 px and two lines", () => {
    const title = talkTitle(154);
    expect(title).toHaveLength(154);
    const fitted = fitText({
      text: title,
      fontFamily: "Liberation Sans",
      fontSize: 30,
      maxWidth: 1500,
      maxLines: 2,
      minSize: 20,
    });
    expect(fitted.lines).toHaveLength(2);
    expect(fitted.fontSize).toBe(30);
    for (const line of fitted.lines) {
      expect(measureCertificateText("Liberation Sans", line, fitted.fontSize)).toBeLessThanOrEqual(1500);
    }
    expect(fitted.lines.join(" ").replace(/…$/, "")).not.toBe("");
  });

  it("does not shrink a short line", () => {
    const fitted = fitText({ text: "Bogotá", fontSize: 30, maxWidth: 1500, maxLines: 2, minSize: 20 });
    expect(fitted).toMatchObject({ lines: ["Bogotá"], fontSize: 30 });
  });

  it("leaves a layout without the new properties on one line at the original size", () => {
    const fitted = fitLayerText(
      { fontFamily: "Liberation Sans", fontSize: 30, align: "left", color: "#1a1a1a", field: "activity_title", x: 0, y: 0 },
      "Un título largo que antes se dibujaba en una sola línea sin ancho",
    );
    expect(fitted.fontSize).toBe(30);
    expect(fitted.lines).toEqual(["Un título largo que antes se dibujaba en una sola línea sin ancho"]);
  });

  it("matches the Liberation Sans file Puppeteer embeds", () => {
    const sample = "Mapeo colaborativo de senderos y puntos de interés en los Andes";
    const regular = readTrueType(readFileSync(path.join(fonts, "LiberationSans-Regular.ttf")));
    const bold = readTrueType(readFileSync(path.join(fonts, "LiberationSans-Bold.ttf")));
    expect(measureCertificateText("Liberation Sans", sample, 30)).toBeCloseTo(regular.measure(sample, 30), 5);
    expect(measureCertificateText("Liberation Sans Bold", sample, 30)).toBeCloseTo(bold.measure(sample, 30), 5);
    expect(measureCertificateText("Noto Sans", sample, 30)).toBeCloseTo(regular.measure(sample, 30), 5);
  });
});

describe("parseCertificateLayout text wrap", () => {
  it("keeps an old layer unchanged and accepts the optional limits", () => {
    const layout = minimalCertificateLayout();
    const old = parseCertificateLayout({
      ...layout,
      layers: [{ field: "event_name", x: 10, y: 10, fontFamily: "Liberation Sans", fontSize: 24, align: "left", color: "#1a1a1a" }],
    });
    expect(old.ok).toBe(true);
    if (old.ok && old.layout.layers[0]?.field !== "permalink_qr") {
      expect(old.layout.layers[0]).not.toHaveProperty("maxWidth");
    }
    const wrapped = parseCertificateLayout({
      ...layout,
      layers: [
        {
          field: "activity_title",
          x: 10,
          y: 10,
          fontFamily: "Liberation Sans",
          fontSize: 30,
          align: "center",
          color: "#1a1a1a",
          maxWidth: 1500,
          maxLines: 2,
          minSize: 20,
        },
      ],
    });
    expect(wrapped.ok).toBe(true);
    const rejected = parseCertificateLayout({
      ...layout,
      layers: [{ field: "activity_title", x: 10, y: 10, fontFamily: "Liberation Sans", fontSize: 30, align: "left", color: "#1a1a1a", maxWidth: 4000 }],
    });
    expect(rejected.ok).toBe(false);
  });
});

function talkTitle(length: number): string {
  const words = ["Mapeo", "colaborativo", "de", "senderos", "rurales", "y", "memoria", "del", "agua", "en", "los", "Andes", "colombianos", "durante", "el", "State", "of", "the", "Map"];
  let title = "";
  let index = 0;
  while (title.length < length) {
    const word = words[index % words.length]!;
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
