import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PublicChrome } from "../certificates/public-chrome";
import type { ReadyChecks } from "./ready-report";
import { statusPage } from "./status-page";

const chrome: PublicChrome = {
  siteName: "Certificados",
  footerText: "Comunidad OpenStreetMap Latam",
  creditEnabled: false,
  softwareName: "certificados",
  softwareRepoUrl: "https://github.com/OSMLatam/certificados",
  creditText: "",
};

const checks: ReadyChecks = {
  database: "up",
  storage: "down",
  redis: "down",
  smtp: "not_configured",
  osm_api: "down",
  osm_job: "up",
  turnstile: "not_configured",
};

describe("status page", () => {
  it("names each component in Spanish and does not print a host or an error", () => {
    const html = statusPage(chrome, checks, new Date("2026-12-01T02:00:00Z"));
    assert.match(html, /Base de datos/);
    assert.match(html, /Almacenamiento/);
    assert.match(html, /Página web/);
    assert.match(html, /Conexión con OpenStreetMap/);
    assert.match(html, /Correo de salida/);
    assert.match(html, /Trabajos programados/);
    assert.match(html, /En servicio/);
    assert.match(html, /No disponible/);
    assert.match(html, /No configurado/);
    assert.match(html, /Última revisión/);
    assert.equal(html.includes("mail."), false);
    assert.equal(html.includes("Error"), false);
  });

  it("omits a job that was never configured, and does not list Redis", () => {
    const html = statusPage(
      chrome,
      { ...checks, osm_job: "not_configured", redis: "not_configured", smtp: "up" },
      new Date("2026-12-01T02:00:00Z"),
    );
    assert.equal(html.includes("Trabajos programados"), false);
    assert.equal(html.includes("Redis"), false);
    assert.equal(html.includes("No configurado"), false);
  });
});
