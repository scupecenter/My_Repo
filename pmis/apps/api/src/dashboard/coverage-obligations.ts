/** FEAT-09 pure rules: population-weighted coverage and forecast. */
export interface AreaCoverage { population: number; covered_population: number }
export function populationCoveredPct(areas: AreaCoverage[]): number | null {
  const total = areas.reduce((s, a) => s + a.population, 0);
  if (total <= 0) return null;
  const covered = areas.reduce((s, a) => s + Math.min(a.covered_population, a.population), 0);
  return Math.round((100 * covered / total) * 1000) / 1000;
}
export function gapPct(targetPct: number, reachedPct: number): number {
  return Math.round((targetPct - reachedPct) * 1000) / 1000;
}
/** Moving a launch wave (more covered population sooner) changes the forecast. */
export function forecastPct(reachedPct: number, targetPct: number, daysToDue: number,
  horizonMonths: number): number {
  const pace = Math.max(0, daysToDue) / Math.max(1, horizonMonths * 30);
  return Math.min(100, Math.round((reachedPct + pace * Math.max(0, targetPct - reachedPct) / 2) * 1000) / 1000);
}
export function isEstimate(method: string): boolean { return method === 'radius'; }
