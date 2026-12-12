/**
 * Pure rules of GET /dashboard/extras (contract 0.15.16; F13 of the features build plan, owner decisions 2026-11-15).
 * No database access here, so the bands, the matrix, the decision tags and the gap totals are unit tested on their own.
 *
 * ENG-19 (contract 0.15.4918): the band edges and the KPI colour live in the shared engine (apps/api/src/common/rag.ts, the
 * twin of the SQL rag_colour); the risk bands take the risk_matrix context of the shared thresholds store, the historic
 * edges as the catalogue default.
 */
import { RISK_DEFAULT, ragColour, riskBands, type RiskThresholds } from "../common/rag";

export type RiskBand = "low" | "medium" | "high" | "critical";

/** The bands of the 5x5 matrix with the catalogue default of the risk_matrix context: score = probability x impact, each 1 to 5. */
export const RISK_BANDS: readonly {
  band: RiskBand;
  min: number;
  max: number;
}[] = riskBands();

/** The score of a risk, or null when probability or impact is not a whole number from 1 to 5. */
export function riskScore(probability: number, impact: number): number | null {
  const ok = (n: number) => Number.isInteger(n) && n >= 1 && n <= 5;
  return ok(probability) && ok(impact) ? probability * impact : null;
}

/** The band of a score (1 to 25) under the risk_matrix context (the catalogue default when none is given), or null for a score that no 5x5 cell can give. */
export function riskBand(score: number, th: RiskThresholds = RISK_DEFAULT): RiskBand | null {
  const hit = riskBands(th).find((b) => score >= b.min && score <= b.max);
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
export function buildRiskMatrix(points: RiskPoint[], th: RiskThresholds = RISK_DEFAULT): {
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
        band: riskBand(score, th) as RiskBand,
        count: counts.get(`${probability}:${impact}`) ?? 0,
      });
    }
  }
  const bands = riskBands(th).map((b) => ({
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

/** F20: the colour of a KPI against its thresholds — since ENG-19 (0.15.4918) a delegate of the shared engine (common/rag.ts), same answers. No value gives `none`. */
export type KpiColour = "green" | "amber" | "red" | "none";
export function kpiColour(
  value: number | null,
  green: number,
  amber: number,
  direction: "higher" | "lower",
): KpiColour {
  return ragColour(value, green, amber, direction);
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
