import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildIdentityCatalog, countryOptionLabel } from "./identity-catalog";

describe("identity catalog", () => {
  it("groups document types by country in display order", () => {
    const catalog = buildIdentityCatalog([
      { countryCode: "co", docTypeCode: "ti", docTypeLabel: "Tarjeta de identidad", displayOrder: 3 },
      { countryCode: "CO", docTypeCode: "cc", docTypeLabel: "Cédula de ciudadanía", displayOrder: 1 },
      { countryCode: "CO", docTypeCode: "ce", docTypeLabel: "Cédula de extranjería", displayOrder: 2 },
    ]);
    assert.deepEqual(catalog, [
      {
        code: "CO",
        name: "Colombia",
        types: [
          { code: "CC", label: "Cédula de ciudadanía" },
          { code: "CE", label: "Cédula de extranjería" },
          { code: "TI", label: "Tarjeta de identidad" },
        ],
      },
    ]);
    assert.equal(countryOptionLabel(catalog[0]!), "CO - Colombia");
  });
});
