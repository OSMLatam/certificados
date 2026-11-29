import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Window } from "happy-dom";
import { BadgesPage } from "./BadgesPage";
import { EventPage } from "./EventPage";

const require = createRequire(path.resolve(import.meta.dirname, "../../../api/package.json"));
const puppeteer = require("puppeteer-core") as typeof import("puppeteer-core");
const axePath = require.resolve("axe-core");
const styles = readFileSync(path.resolve(import.meta.dirname, "../styles.css"), "utf8");

describe("badge image screens", () => {
  it("the instance screen has no serious or critical axe violations", async () => {
    await expectClean("/admin/badges", createElement(BadgesPage), (url) => {
      if (url.includes("/auth/me")) {
        return reply({ id: "1", role: "admin", osmUsername: "ana", isActive: true, instance: "osm_lat" });
      }
      return reply({ hasOwnImage: false, imageUrl: "/badges/default.svg", source: "default" });
    });
  });

  it("the event badge block has no serious or critical axe violations", async () => {
    await expectClean("/admin/events/event-1", createElement(EventPage, { eventId: "event-1" }), (url) => {
      if (url.includes("/auth/me")) {
        return reply({ id: "1", role: "editor", osmUsername: "ana", isActive: true, instance: "osm_lat" });
      }
      if (url.includes("/badge-image")) {
        return reply({ hasOwnImage: false, imageUrl: "/badges/default.svg", source: "instance" });
      }
      if (url.includes("/participants")) {
        return reply({ items: [] });
      }
      if (url.includes("/venues")) {
        return reply({ items: [] });
      }
      return reply({
        id: "event-1",
        name: "Mapatón",
        status: "draft",
        countryCode: "CO",
        startDate: "2026-11-22",
        allowedRoles: ["asistente"],
        pregeneratedOnly: false,
        defaultTemplateId: "template-1",
        venueCount: 0,
        participantCount: 0,
      });
    });
  });
});

async function expectClean(url: string, node: ReturnType<typeof createElement>, handler: (url: string) => ReturnType<typeof reply>) {
  const dom = new Window({ url: `http://localhost${url}` });
  const previous = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch };
  Object.assign(globalThis, {
    window: dom,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    DocumentFragment: dom.DocumentFragment,
    navigator: dom.navigator,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (input: string) => handler(String(input)),
  });
  const browser = await puppeteer.launch({
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/chromium",
    headless: true,
    args: ["--disable-dev-shm-usage", "--disable-gpu", ...(process.env.PUPPETEER_NO_SANDBOX === "true" ? ["--no-sandbox", "--disable-setuid-sandbox"] : [])],
  });
  try {
    const root = createRoot(dom.document.body);
    await act(async () => {
      root.render(node);
    });
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    if (url.endsWith("/badges")) {
      assert.match(dom.document.body.textContent ?? "", /Subir imagen/);
      assert.match(dom.document.body.textContent ?? "", /Quitar imagen \(volver a la predeterminada\)/);
    } else {
      assert.match(dom.document.body.textContent ?? "", /Imagen de la insignia/);
      assert.match(dom.document.body.textContent ?? "", /Se usa la imagen de la instancia/);
    }
    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${dom.document.title}</title><style>${styles}</style></head><body>${dom.document.body.innerHTML}</body></html>`;
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "domcontentloaded" });
    await page.addScriptTag({ path: axePath });
    const violations = await page.evaluate(async () => {
      const result = await window.axe.run(document);
      return result.violations
        .filter((item) => item.impact === "serious" || item.impact === "critical")
        .map((item) => `${item.impact ?? ""} ${item.id}: ${item.help}`);
    });
    assert.deepEqual(violations, []);
    await act(async () => {
      root.unmount();
    });
  } finally {
    await browser.close();
    Object.assign(globalThis, previous);
    await dom.close();
  }
}

function reply(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

declare global {
  interface Window {
    axe: {
      run(context: Document): Promise<{ violations: { id: string; impact: string | null; help: string }[] }>;
    };
  }
}
