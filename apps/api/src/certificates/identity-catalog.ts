export type IdentityDocType = {
  code: string;
  label: string;
};

export type IdentityCountry = {
  code: string;
  name: string;
  types: IdentityDocType[];
};

export type IdentityConfigRow = {
  countryCode: string;
  docTypeCode: string;
  docTypeLabel: string;
  displayOrder: number;
};

export function buildIdentityCatalog(rows: IdentityConfigRow[]): IdentityCountry[] {
  const byCountry = new Map<string, IdentityDocType[]>();
  const ordered = rows
    .map((row) => ({
      countryCode: row.countryCode.trim().toUpperCase(),
      docTypeCode: row.docTypeCode.trim().toUpperCase(),
      docTypeLabel: row.docTypeLabel.trim() || row.docTypeCode.trim().toUpperCase(),
      displayOrder: row.displayOrder,
    }))
    .filter((row) => row.countryCode.length > 0)
    .sort(
      (left, right) =>
        left.countryCode.localeCompare(right.countryCode, "en") ||
        left.displayOrder - right.displayOrder ||
        left.docTypeCode.localeCompare(right.docTypeCode, "en"),
    );
  for (const row of ordered) {
    const types = byCountry.get(row.countryCode) ?? [];
    types.push({ code: row.docTypeCode, label: row.docTypeLabel });
    byCountry.set(row.countryCode, types);
  }
  return [...byCountry.entries()].map(([code, types]) => ({
    code,
    name: countryDisplayName(code),
    types,
  }));
}

export function countryDisplayName(code: string): string {
  try {
    return new Intl.DisplayNames(["es"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function countryOptionLabel(country: IdentityCountry): string {
  return `${country.code} - ${country.name}`;
}
