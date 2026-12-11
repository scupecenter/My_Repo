// PMO-05 (0.15.9905): small helpers for the portfolio risk view. The score
// and band themselves come from the API (0780: score = probability x impact,
// bands low 1-4, medium 5-9, high 10-16, critical 20-25); these helpers only
// shape what the API returns for display.

export type RiskBand = "low" | "medium" | "high" | "critical";

export interface PmoTrendItem {
  week_start: string;
  week_end: string;
  exposure: number | null;
  risk_count: number | null;
  open_count: number | null;
  critical: number | null;
  high: number | null;
  medium: number | null;
  low: number | null;
  snapshot_date: string | null;
}

export interface PmoAggregation {
  available: boolean;
  portfolio: {
    risk_total: number;
    open_total: number;
    unassigned_total: number;
    total_exposure: number;
    by_band: Record<string, number>;
  };
  sites: Array<{
    site_id: string;
    site_code: string;
    risk_total: number;
    open_total: number;
    total_exposure: number;
    by_band: Record<string, number>;
  }>;
  top_risks: Array<{
    entity_id: string;
    record_id: string | null;
    risk_id: string;
    statement: string | null;
    score: number | null;
    band: RiskBand | null;
    status: string;
  }>;
  pmo_type?: string;
}

/** The band order for display, worst first. */
export const BAND_ORDER: RiskBand[] = ["critical", "high", "medium", "low"];

export function bandOf(score: number | null | undefined): RiskBand | null {
  if (score === null || score === undefined) return null;
  if (score >= 20) return "critical";
  if (score >= 10) return "high";
  if (score >= 5) return "medium";
  if (score >= 1) return "low";
  return null;
}

/**
 * The exposure change across a trend series: the difference between the
 * last week that has a snapshot and the first week that has one. Weeks
 * without a snapshot carry null, never zero.
 */
export function trendChange(items: PmoTrendItem[]): number | null {
  const withSnapshot = items.filter((i) => i.exposure !== null);
  if (withSnapshot.length < 2) return null;
  const first = withSnapshot[0].exposure as number;
  const last = withSnapshot[withSnapshot.length - 1].exposure as number;
  return last - first;
}

/** The sites of a roll-up, worst exposure first. */
export function sortSitesByExposure(
  sites: PmoAggregation["sites"],
): PmoAggregation["sites"] {
  return [...sites].sort(
    (a, b) => b.total_exposure - a.total_exposure || a.site_code.localeCompare(b.site_code),
  );
}
