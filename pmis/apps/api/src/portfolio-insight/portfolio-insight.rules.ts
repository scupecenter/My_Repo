// Portfolio insight (10947): stakeholder engagement, internal benchmarking, telecom capability map,
// contractor 360, coverage layer and lessons for new projects. Pure rules mirroring the DB doors.
export const PORTFOLIO_INSIGHT_LABELS = {
  en: { stakeholderEngagement: 'Stakeholder engagement', benchmarking: 'Internal benchmarking', capabilityMap: 'Telecom capability map', contractor360: 'Contractor 360', coverageLayer: 'Coverage layer', lessons: 'Lessons for new projects' },
  ar: { stakeholderEngagement: 'إشراك أصحاب المصلحة', benchmarking: 'المقارنة المرجعية الداخلية', capabilityMap: 'خريطة قدرات الاتصالات', contractor360: 'المقاول 360', coverageLayer: 'طبقة التغطية', lessons: 'الدروس للمشاريع الجديدة' },
} as const;
export const engagementQuadrant = (influence: number | null, interest: number | null): string =>
  (influence ?? 0) >= 4 && (interest ?? 0) >= 4 ? 'manage_closely'
  : (influence ?? 0) >= 4 ? 'keep_satisfied'
  : (interest ?? 0) >= 4 ? 'keep_informed' : 'monitor';
export const median = (vals: number[]): number | null => {
  if (vals.length === 0) return null;
  const s = [...vals].sort((a, b) => a - b); const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] ?? null) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
};
export const benchmarkRank = (rows: { scopeRef: string; value: number }[], higherIsBetter: boolean) => {
  const med = median(rows.map((r) => r.value));
  const best = rows.length ? (higherIsBetter ? Math.max(...rows.map((r) => r.value)) : Math.min(...rows.map((r) => r.value))) : null;
  return [...rows].sort((a, b) => higherIsBetter ? b.value - a.value : a.value - b.value)
    .map((r, i) => ({ ...r, rank: i + 1, gapToMedian: med === null ? null : r.value - med, gapToBest: best === null ? null : r.value - best }));
};
export const capabilityGap = (maturity: number, target: number | null, defaultTarget = 3): number =>
  Math.max(0, (target ?? defaultTarget) - maturity);
export const contractor360Score = (v: { qualityTotal: number; qualityFailed: number; snagsTotal: number; snagsOverdue: number; issuesOpen: number; contractsActive: number }, minSample = 3): number | null => {
  if (v.qualityTotal + v.snagsTotal < minSample) return null;
  const score = 100
    - (v.qualityTotal > 0 ? v.qualityFailed * 40 / v.qualityTotal : 0)
    - (v.snagsTotal > 0 ? v.snagsOverdue * 30 / v.snagsTotal : 0)
    - Math.min(20, v.issuesOpen * 2)
    - (v.contractsActive === 0 ? 10 : 0);
  return Math.round(Math.max(0, score) * 10) / 10;
};
/** Great-circle distance in km, for judging coverage overlap on the existing map. */
export const haversineKm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number => {
  const rad = (d: number) => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 10) / 10;
};
export const coverageOverlaps = (a: { lat: number; lon: number; radiusKm: number }, b: { lat: number; lon: number; radiusKm: number }): boolean =>
  haversineKm(a, b) < a.radiusKm + b.radiusKm;
