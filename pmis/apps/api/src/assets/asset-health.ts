// FEAT-16: asset health, risk and multi-year renewal plan rules.
// Pure mirrors of the SQL doors in 202612312311 so the accept cases are
// proven by targeted tests: a lower budget moves lines later and shows
// the higher remaining risk; approving a line creates one PMO demand.

export interface HealthInput {
  condition: 'good' | 'fair' | 'poor' | 'failed' | null;
  criticality: 'low' | 'medium' | 'high' | 'critical' | null;
  ageMonths: number | null;
  usefulLifeMonths: number | null;
  replacementOverdue: boolean;
  supportEnded: boolean;
  failureCount: number;
  meterRatio: number | null;
  batteryTestPct: number | null;
  replacementCost: number | null;
}

export interface HealthResult {
  score: number;
  failureProbability: number;
  riskValue: number;
  factors: Record<string, number>;
}

const CONDITION: Record<string, number> = { good: 100, fair: 70, poor: 35, failed: 0 };
const CRITICALITY: Record<string, number> = { low: 0.25, medium: 0.5, high: 0.8, critical: 1 };

export function healthScore(input: HealthInput): HealthResult {
  const ageRatio = input.ageMonths !== null && input.usefulLifeMonths
    ? Math.min(1.5, input.ageMonths / input.usefulLifeMonths) : 0.5;
  const factors: Record<string, number> = {
    age: Math.round(100 * (1 - Math.min(1, ageRatio))),
    condition: CONDITION[input.condition ?? 'fair'] ?? 70,
    failures: Math.max(0, 100 - input.failureCount * 15),
    meter: input.meterRatio === null ? 80 : Math.round(100 * (1 - Math.min(1, input.meterRatio))),
    battery: input.batteryTestPct === null ? 80 : Math.max(0, Math.min(100, input.batteryTestPct)),
    support: input.supportEnded ? 20 : 100,
    replacement_due: input.replacementOverdue ? 10 : 100,
  };
  const weights: Record<string, number> = {
    age: 25, condition: 25, failures: 15, meter: 10, battery: 10, support: 10, replacement_due: 5,
  };
  const totalWeight = Object.values(weights).reduce((a, b) => a + b, 0);
  const score = Math.round(
    Object.entries(factors).reduce((sum, [k, v]) => sum + v * (weights[k] ?? 0), 0) / totalWeight,
  );
  const failureProbability = Math.round((100 - score) * 10) / 1000;
  const riskValue = Math.round(
    failureProbability * (CRITICALITY[input.criticality ?? 'medium'] ?? 0.5)
    * (input.replacementCost ?? 0) * 100,
  ) / 100;
  return { score, failureProbability, riskValue, factors };
}

export interface RenewalLine {
  id: string;
  assetId: string | null;
  year: number;
  cost: number;
  riskBefore: number;
  riskAfter: number;
}

export interface SimulatedLine extends RenewalLine {
  status: 'proposed' | 'deferred';
}

/** Greedy by highest risk first; a line that does not fit the year budget
 *  moves to the next year, and past the plan horizon it is deferred with
 *  its full risk remaining (riskAfter = riskBefore). */
export function simulateBudget(
  lines: RenewalLine[], yearFrom: number, yearTo: number, budgetPerYear: number,
): { lines: SimulatedLine[]; totalCost: number; riskBefore: number; riskAfter: number; deferred: number } {
  const spent = new Map<number, number>();
  const ordered = [...lines].sort((a, b) => b.riskBefore - a.riskBefore);
  const out: SimulatedLine[] = ordered.map((line) => {
    let year = Math.max(yearFrom, Math.min(yearTo, line.year));
    while (year <= yearTo && (spent.get(year) ?? 0) + line.cost > budgetPerYear) year += 1;
    if (year > yearTo) {
      return { ...line, year: yearTo + 1, status: 'deferred' as const, riskAfter: line.riskBefore };
    }
    spent.set(year, (spent.get(year) ?? 0) + line.cost);
    return { ...line, year, status: 'proposed' as const };
  });
  return {
    lines: out,
    totalCost: out.filter((l) => l.status === 'proposed').reduce((s, l) => s + l.cost, 0),
    riskBefore: out.reduce((s, l) => s + l.riskBefore, 0),
    riskAfter: out.reduce((s, l) => s + l.riskAfter, 0),
    deferred: out.filter((l) => l.status === 'deferred').length,
  };
}

export function healthKpi(scores: Array<{ score: number; riskValue: number }>): {
  poorPct: number; riskValue: number; backlog: number;
} {
  const poor = scores.filter((s) => s.score < 50);
  return {
    poorPct: scores.length ? Math.round((1000 * poor.length) / scores.length) / 10 : 0,
    riskValue: Math.round(scores.reduce((s, x) => s + x.riskValue, 0) * 100) / 100,
    backlog: poor.length,
  };
}
