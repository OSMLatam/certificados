export type OsmUserSnapshot = {
  id: string;
  displayName: string;
  accountCreated: string;
  changesets: number;
  traces: number;
};

export type CriteriaRule = {
  metric: string;
  operator: ">=";
  value: number;
};

const API_METRICS = new Set(["account_age_years", "changesets_count", "traces_count"]);

const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

export function parseChangesetUid(xml: string): string | null {
  const tag = xml.match(/<changeset\b([^>]*?)\/?>/);
  const uid = tag?.[1]?.match(/\buid="(\d+)"/);
  return uid?.[1] ?? null;
}

export function parseOsmPublicUserXml(xml: string): OsmUserSnapshot | null {
  const tag = xml.match(/<user\b([^>]*)>/);
  if (!tag?.[1]) {
    return null;
  }
  const id = tag[1].match(/\bid="(\d+)"/);
  const name = tag[1].match(/\bdisplay_name="([^"]*)"/);
  const created = tag[1].match(/\baccount_created="([^"]+)"/);
  if (!id?.[1] || !name?.[1] || !created?.[1]) {
    return null;
  }
  return {
    id: id[1],
    displayName: decodeXml(name[1]),
    accountCreated: created[1],
    changesets: countOf(xml, "changesets"),
    traces: countOf(xml, "traces"),
  };
}

export function metricValue(user: OsmUserSnapshot, metric: string, now: Date): number | null {
  if (!API_METRICS.has(metric)) {
    return null;
  }
  if (metric === "changesets_count") {
    return user.changesets;
  }
  if (metric === "traces_count") {
    return user.traces;
  }
  const created = Date.parse(user.accountCreated);
  if (Number.isNaN(created)) {
    return null;
  }
  return (now.getTime() - created) / YEAR_MS;
}

export function ruleMatches(user: OsmUserSnapshot, rule: CriteriaRule, now: Date): boolean {
  if (rule.operator !== ">=" || !Number.isFinite(rule.value)) {
    return false;
  }
  const value = metricValue(user, rule.metric, now);
  return value !== null && value >= rule.value;
}

export function readCriteriaRule(value: unknown): CriteriaRule | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as { metric?: unknown; operator?: unknown; value?: unknown };
  if (typeof record.metric !== "string" || record.operator !== ">=" || typeof record.value !== "number") {
    return null;
  }
  return { metric: record.metric, operator: ">=", value: record.value };
}

function countOf(xml: string, tag: string): number {
  const match = xml.match(new RegExp(`<${tag}\\b[^>]*\\bcount="(\\d+)"`));
  return match?.[1] ? Number(match[1]) : 0;
}

function decodeXml(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}
