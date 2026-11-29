import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Window } from "happy-dom";
import { ParticipantsSearchPage } from "./ParticipantsSearchPage";

const require = createRequire(path.resolve(import.meta.dirname, "../../../api/package.json"));
const puppeteer = require("puppeteer-core") as typeof import("puppeteer-core");
const axePath = require.resolve("axe-core");
const styles = readFileSync(path.resolve(import.meta.dirname, "../styles.css"), "utf8");

describe("participant search accessibility", () => {
  it("has no serious or critical axe violations", async () => {
    const dom = new Window({ url: "http://localhost/admin/participants" });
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
      fetch: async (input: string) => {
        const url = String(input);
        if (url.includes("/auth/me")) {
          return reply({ id: "1", role: "admin", osmUsername: "ana", isActive: true, instance: "osm_lat" });
        }
        if (url.includes("/admin/events")) {
          return reply({ items: [{ id: "event-1", name: "Mapatón" }] });
        }
        return reply({
          items: [
            {
              id: "person-1",
              fullName: "Andrés Gómez",
              event: { id: "event-1", name: "Mapatón", startDate: "2026-11-22" },
              venue: { id: "venue-1", name: "Bogotá" },
              email: "an***@example.org",
              document: { countryCode: "CO", docTypeCode: "CC", docNumber: "******0010" },
              certificates: [
                {
                  roleCode: "asistente",
                  roleLabel: "Asistente",
                  activityTitle: "Mapatón de prueba",
                  status: "issued",
                  slug: "AbC123xyZ012",
                  badgeSlug: "badgeSLUG123",
                  folio: null,
                },
                {
                  roleCode: "voluntario",
                  roleLabel: "Voluntario",
                  activityTitle: null,
                  status: "pending",
                  slug: "CdE456uvW345",
                  badgeSlug: null,
                  folio: null,
                },
              ],
            },
          ],
          meta: { page: 1, pageSize: 20, total: 1 },
        });
      },
    });
    const browser = await puppeteer.launch({
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/chromium",
      headless: true,
      args: ["--disable-dev-shm-usage", "--disable-gpu", ...(process.env.PUPPETEER_NO_SANDBOX === "true" ? ["--no-sandbox", "--disable-setuid-sandbox"] : [])],
    });
    try {
      const root = createRoot(dom.document.body);
      await act(async () => {
        root.render(createElement(ParticipantsSearchPage));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      const input = dom.document.querySelector("#participant-query");
      assert.ok(input instanceof dom.HTMLInputElement);
      input.value = "gomez";
      await act(async () => {
        dom.document.querySelector("form")?.dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      assert.match(dom.document.body.textContent ?? "", /1 resultado/);
      assert.match(dom.document.body.textContent ?? "", /no se lo digas por chat ni por teléfono/);
      assert.equal(dom.document.querySelector("table th")?.textContent, "Nombre");
      const bodyRows = [...dom.document.querySelectorAll("tbody tr")];
      assert.equal(bodyRows.length, 2);
      assert.equal(bodyRows[0]?.querySelector("td")?.getAttribute("rowspan"), "2");
      assert.equal(bodyRows[1]?.querySelectorAll("td").length, 3);
      assert.equal(dom.document.querySelector<HTMLInputElement>("#participant-withdrawn")?.checked, false);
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
  });
});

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
