import type { Prisma, PrismaClient } from "@prisma/client";

type CatalogDb = Pick<PrismaClient, "badgeClass"> | Prisma.TransactionClient;

type CatalogItem = {
  code: string;
  name: string;
  description: string;
  narrative: string;
  metric: string;
  value: number;
  source: "osm_api" | "manual_import";
};

const FAMILIES: Array<{ metric: string; source: CatalogItem["source"]; unit: string; steps: number[] }> = [
  { metric: "account_age_years", source: "osm_api", unit: "años", steps: [1, 5, 10, 20] },
  { metric: "changesets_count", source: "osm_api", unit: "changesets", steps: [25, 100, 1000, 10000, 25000, 75000, 100000] },
  { metric: "traces_count", source: "osm_api", unit: "trazas", steps: [1, 10, 100, 1000, 5000] },
  { metric: "mapping_days", source: "manual_import", unit: "días mapeando", steps: [7, 30, 100, 365, 1000, 2000] },
  { metric: "diary_entries", source: "manual_import", unit: "entradas de diario", steps: [1, 5, 20, 100] },
  { metric: "friends_count", source: "manual_import", unit: "amigos", steps: [1, 10, 50] },
  { metric: "notes_opened", source: "manual_import", unit: "notas abiertas", steps: [1, 10, 100, 1000, 5000] },
  { metric: "notes_closed", source: "manual_import", unit: "notas cerradas", steps: [1, 10, 100, 1000, 5000] },
];

export function osmActivityCatalog(): CatalogItem[] {
  return FAMILIES.flatMap((family) =>
    family.steps.map((value) => ({
      code: codeFor(family.metric, value),
      name: nameFor(family.metric, value),
      description: `Alcanzó ${value} ${family.unit} en OpenStreetMap.`,
      narrative:
        family.source === "osm_api"
          ? `Conteo verificado con la API de usuario de OpenStreetMap (${family.metric} >= ${value}).`
          : `Se otorga con un CSV de awardees. La API de usuario no publica ${family.unit}.`,
      metric: family.metric,
      value,
      source: family.source,
    })),
  );
}

export async function seedOsmActivityClasses(db: CatalogDb): Promise<number> {
  let created = 0;
  for (const item of osmActivityCatalog()) {
    const existing = await db.badgeClass.findUnique({ where: { code: item.code } });
    if (existing) {
      continue;
    }
    await db.badgeClass.create({
      data: {
        code: item.code,
        type: "osm_activity",
        name: item.name,
        description: item.description,
        criteriaNarrative: item.narrative,
        criteriaRule: { metric: item.metric, operator: ">=", value: item.value },
        externalSource: item.source,
      },
    });
    created += 1;
  }
  return created;
}

function codeFor(metric: string, value: number): string {
  if (metric === "account_age_years") {
    return `osm-account-${value}y`;
  }
  if (metric === "changesets_count") {
    return `osm-changesets-${value}`;
  }
  if (metric === "traces_count") {
    return `osm-traces-${value}`;
  }
  if (metric === "mapping_days") {
    return `osm-mapping-days-${value}`;
  }
  if (metric === "diary_entries") {
    return `osm-diary-${value}`;
  }
  if (metric === "friends_count") {
    return `osm-friends-${value}`;
  }
  if (metric === "notes_opened") {
    return `osm-notes-opened-${value}`;
  }
  return `osm-notes-closed-${value}`;
}

function nameFor(metric: string, value: number): string {
  if (metric === "account_age_years") {
    return value === 1 ? "1 año en OpenStreetMap" : `${value} años en OpenStreetMap`;
  }
  if (metric === "changesets_count") {
    return `${value} changesets en OpenStreetMap`;
  }
  if (metric === "traces_count") {
    return value === 1 ? "1 traza GPS en OpenStreetMap" : `${value} trazas GPS en OpenStreetMap`;
  }
  if (metric === "mapping_days") {
    return `${value} días mapeando en OpenStreetMap`;
  }
  if (metric === "diary_entries") {
    return value === 1 ? "1 entrada de diario en OpenStreetMap" : `${value} entradas de diario en OpenStreetMap`;
  }
  if (metric === "friends_count") {
    return value === 1 ? "1 amigo en OpenStreetMap" : `${value} amigos en OpenStreetMap`;
  }
  if (metric === "notes_opened") {
    return value === 1 ? "1 nota abierta en OpenStreetMap" : `${value} notas abiertas en OpenStreetMap`;
  }
  return value === 1 ? "1 nota cerrada en OpenStreetMap" : `${value} notas cerradas en OpenStreetMap`;
}
