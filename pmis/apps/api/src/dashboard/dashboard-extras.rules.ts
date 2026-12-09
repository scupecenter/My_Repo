/**
 * Pure rules of GET /dashboard/extras (contract 0.15.16; F13 of the features build plan, owner decisions 2026-11-15).
 * No database access here, so the bands, the matrix, the decision tags and the gap totals are unit tested on their own.
 */

export type RiskBand = "low" | "medium" | "high" | "critical";

/** The bands of the 5x5 matrix (owner default of 2026-11-15, a setting for the administrator): score = probability x impact, each 1 to 5. */
export const RISK_BANDS: readonly {
  band: RiskBand;
  min: number;
  max: number;
}[] = [
  { band: "low", min: 1, max: 4 },
  { band: "medium", min: 5, max: 9 },
  { band: "high", min: 10, max: 16 },
  { band: "critical", min: 20, max: 25 },
];

/** The score of a risk, or null when probability or impact is not a whole number from 1 to 5. */
export function riskScore(probability: number, impact: number): number | null {
  const ok = (n: number) => Number.isInteger(n) && n >= 1 && n <= 5;
  return ok(probability) && ok(impact) ? probability * impact : null;
}

/** The band of a score (1 to 25), or null for a score that no 5x5 cell can give. */
export function riskBand(score: number): RiskBand | null {
  const hit = RISK_BANDS.find((b) => score >= b.min && score <= b.max);
  return hit ? hit.band : null;
}

/** A decision tag (F13 item 4): a high or critical open risk is acted on now, every other open risk is watched. Read only, it changes no status. */
export function decisionTag(band: RiskBand): "act_now" | "watch" {
  return band === "high" || band === "critical" ? "act_now" : "watch";
}

export interface RiskPoint {
  probability: number;
  impact: number;
}

/** The 25 cells in the order of probability (rows) then impact (columns), with the count of open risks in each, the bands and the risks left out. */
export function buildRiskMatrix(points: RiskPoint[]): {
  cells: {
    probability: number;
    impact: number;
    score: number;
    band: RiskBand;
    count: number;
  }[];
  bands: { band: RiskBand; min: number; max: number; count: number }[];
  invalid_total: number;
} {
  const counts = new Map<string, number>();
  let invalid = 0;
  for (const p of points) {
    const s = riskScore(p.probability, p.impact);
    if (s === null) {
      invalid += 1;
      continue;
    }
    const key = `${p.probability}:${p.impact}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const cells: {
    probability: number;
    impact: number;
    score: number;
    band: RiskBand;
    count: number;
  }[] = [];
  for (let probability = 1; probability <= 5; probability += 1) {
    for (let impact = 1; impact <= 5; impact += 1) {
      const score = probability * impact;
      cells.push({
        probability,
        impact,
        score,
        band: riskBand(score) as RiskBand,
        count: counts.get(`${probability}:${impact}`) ?? 0,
      });
    }
  }
  const bands = RISK_BANDS.map((b) => ({
    ...b,
    count: cells
      .filter((c) => c.band === b.band)
      .reduce((n, c) => n + c.count, 0),
  }));
  return { cells, bands, invalid_total: invalid };
}

/** Open risks sorted for the top list: highest score first, then by code. */
export function sortRisksForTop<T extends { score: number; risk_code: string }>(
  rows: T[],
): T[] {
  return [...rows].sort(
    (a, b) =>
      b.score - a.score ||
      (a.risk_code < b.risk_code ? -1 : a.risk_code > b.risk_code ? 1 : 0),
  );
}

export interface SiteGapReport {
  count: number;
  items: { kind: string; field?: string | null }[];
}

/** Totals of the data quality panel from the gap reports of the sites (`site_data_gaps`). Keys: kind, and the field for a missing field. */
export function aggregateGaps(reports: SiteGapReport[]): {
  sites_checked: number;
  sites_with_gaps: number;
  gaps_total: number;
  by_kind: { kind: string; field: string | null; count: number }[];
} {
  const byKind = new Map<
    string,
    { kind: string; field: string | null; count: number }
  >();
  let withGaps = 0;
  let total = 0;
  for (const r of reports) {
    if (r.count > 0) withGaps += 1;
    total += r.count;
    for (const item of r.items) {
      const field = item.kind === "missing_field" ? (item.field ?? null) : null;
      const key = `${item.kind}|${field ?? ""}`;
      const cur = byKind.get(key) ?? { kind: item.kind, field, count: 0 };
      cur.count += 1;
      byKind.set(key, cur);
    }
  }
  const by_kind = [...byKind.values()].sort(
    (a, b) =>
      b.count - a.count ||
      (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) ||
      (a.field ?? "").localeCompare(b.field ?? ""),
  );
  return {
    sites_checked: reports.length,
    sites_with_gaps: withGaps,
    gaps_total: total,
    by_kind,
  };
}

/** F20: the colour of a KPI against its thresholds. A higher-is-better KPI is green from `green` and amber from `amber`; a lower-is-better KPI is green at or below `green` and amber at or below `amber`. No value gives `none`. */
export type KpiColour = "green" | "amber" | "red" | "none";
export function kpiColour(
  value: number | null,
  green: number,
  amber: number,
  direction: "higher" | "lower",
): KpiColour {
  if (value === null || !Number.isFinite(value)) return "none";
  if (direction === "higher") {
    if (value >= green) return "green";
    if (value >= amber) return "amber";
    return "red";
  }
  if (value <= green) return "green";
  if (value <= amber) return "amber";
  return "red";
}

/** F20: a share in percent from a count and a base, rounded to one decimal; null when the base is zero. */
export function sharePct(part: number, base: number): number | null {
  if (!base) return null;
  return Math.round((part / base) * 1000) / 10;
}

/** F20 (migration 0113): the On-Air count of the month against the monthly target, in percent; null when there is no target (or it is zero). */
export function targetPct(count: number, target: number | null): number | null {
  if (target === null || target <= 0) return null;
  return Math.round((count / target) * 1000) / 10;
}

/** F20: the 85th percentile of a time in state, in working days, to one decimal; null when there is no interval. */
export function roundDays(days: number | null): number | null {
  if (days === null || !Number.isFinite(days)) return null;
  return Math.round(days * 10) / 10;
}

/** The bins of the MW RSL deviation histogram (SC-33), in dB.  */
export const RSL_BINS: readonly { code: string; min: number | null; max: number | null }[] = [
  { code: "lt_m9", min: null, max: -9 },
  { code: "m9_m6", min: -9, max: -6 },
  { code: "m6_m3", min: -6, max: -3 },
  { code: "m3_m1", min: -3, max: -1 },
  { code: "pm1", min: -1, max: 1 },
  { code: "p1_p3", min: 1, max: 3 },
  { code: "p3_p6", min: 3, max: 6 },
  { code: "p6_p9", min: 6, max: 9 },
  { code: "gt_p9", min: 9, max: null },
];

/** A raw RSL deviation (site master column CZ) as a number, or null when it is empty, not numeric or not below 40 dB in size (the spec keeps |x| < 40 only). */
export function rslValue(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  const n = Number(String(raw).trim());
  return Number.isFinite(n) && Math.abs(n) < 40 ? n : null;
}

/** The bin code of a deviation: -1 to 1 is the middle bin, each outer bin includes its edge nearer to zero. */
export function rslBin(x: number): string {
  if (x >= -1 && x <= 1) return "pm1";
  if (x < 0) return x < -9 ? "lt_m9" : x < -6 ? "m9_m6" : x < -3 ? "m6_m3" : "m3_m1";
  return x <= 3 ? "p1_p3" : x <= 6 ? "p3_p6" : x <= 9 ? "p6_p9" : "gt_p9";
}

/** The card figures: the links counted, the links more than the tolerance away from zero, and the histogram. */
export function rslSummary(values: (string | null)[], toleranceDb: number) {
  const nums = values.map(rslValue).filter((x): x is number => x !== null);
  const counts: Record<string, number> = Object.fromEntries(RSL_BINS.map((b) => [b.code, 0]));
  for (const x of nums) counts[rslBin(x)] += 1;
  return {
    tolerance_db: toleranceDb,
    links_total: nums.length,
    outside_tolerance: nums.filter((x) => Math.abs(x) > toleranceDb).length,
    bins: RSL_BINS.map((b) => ({ code: b.code, min_db: b.min, max_db: b.max, count: counts[b.code] })),
  };
}
