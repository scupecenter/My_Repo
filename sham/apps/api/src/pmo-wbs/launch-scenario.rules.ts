// Launch waves, material readiness and scenario compare/promote (10946): pure rules mirroring the DB doors.
export const LAUNCH_SCENARIO_LABELS = {
  en: { launchWave: 'Launch wave', materialReadiness: 'Material readiness', scenario: 'Scenario', approvedPlan: 'Approved plan', canApprove: 'Can approve' },
  ar: { launchWave: 'موجة الإطلاق', materialReadiness: 'جاهزية المواد', scenario: 'السيناريو', approvedPlan: 'الخطة المعتمدة', canApprove: 'يمكنه الاعتماد' },
} as const;
export const readinessPct = (lines: { required: number; delivered: number }[]): number | null => {
  const req = lines.reduce((a, l) => a + l.required, 0);
  if (req <= 0) return null;
  return Math.round(Math.min(100, lines.reduce((a, l) => a + Math.min(l.delivered, l.required), 0) * 100 / req) * 10) / 10;
};
export const readinessBand = (pct: number | null, readyPct = 100, amberPct = 80): 'ready' | 'amber' | 'red' | 'unknown' =>
  pct === null ? 'unknown' : pct >= readyPct ? 'ready' : pct >= amberPct ? 'amber' : 'red';
export interface ScenarioMetrics { code: string; cost: number | null; finishDate: string | null; siteCount: number | null; riskScore: number | null; benefitScore: number | null }
export const scenarioDeltas = (base: ScenarioMetrics, s: ScenarioMetrics) => ({
  code: s.code,
  costDelta: s.cost !== null && base.cost !== null ? s.cost - base.cost : null,
  finishDeltaDays: s.finishDate && base.finishDate
    ? Math.round((Date.parse(s.finishDate + 'T00:00:00Z') - Date.parse(base.finishDate + 'T00:00:00Z')) / 86400000) : null,
  siteCountDelta: s.siteCount !== null && base.siteCount !== null ? s.siteCount - base.siteCount : null,
});
/** Weighted score 0..100 over a compared set: cheaper, earlier, lower risk and higher benefit score more. */
const DEFAULT_WEIGHTS = { cost: 40, time: 30, risk: 15, benefit: 15 };
export const scenarioScores = (set: ScenarioMetrics[], w = DEFAULT_WEIGHTS): Record<string, number> => {
  const norm = (vals: (number | null)[], v: number | null, lowerBetter: boolean) => {
    const present = vals.filter((x): x is number => x !== null);
    if (v === null || present.length === 0) return 0.5;
    const min = Math.min(...present), max = Math.max(...present);
    if (max === min) return 1;
    const t = (v - min) / (max - min);
    return lowerBetter ? 1 - t : t;
  };
  const total = w.cost + w.time + w.risk + w.benefit || 1;
  const out: Record<string, number> = {};
  for (const s of set) {
    const finish = s.finishDate ? Date.parse(s.finishDate + 'T00:00:00Z') : null;
    const finishes = set.map((x) => x.finishDate ? Date.parse(x.finishDate + 'T00:00:00Z') : null);
    out[s.code] = Math.round(100 * (
      w.cost * norm(set.map((x) => x.cost), s.cost, true)
      + w.time * norm(finishes, finish, true)
      + w.risk * norm(set.map((x) => x.riskScore), s.riskScore, true)
      + w.benefit * norm(set.map((x) => x.benefitScore), s.benefitScore, false)) / total * 10) / 10;
  }
  return out;
};
export const canPromote = (status: string, canApprove: boolean, requireApproved = true): boolean =>
  canApprove && (!requireApproved || status === 'approved');
