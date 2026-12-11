/** C5-10 (v2): the pure trend helpers behind the health badge. */

export type HealthDirection = 'up' | 'down' | 'flat' | 'none';

/** The direction of a score against its previous day: 'none' when there is no previous day. */
export function directionOf(score: number | null, previous: number | null): HealthDirection {
  if (score === null || previous === null) return 'none';
  if (score > previous) return 'up';
  if (score < previous) return 'down';
  return 'flat';
}

/** True when the number shown was computed more than `staleDays` ago (the setting `dashboard.health_alerts`, default 7). */
export function isStale(computedAt: string | null | undefined, staleDays: number): boolean {
  if (!computedAt) return true;
  const at = new Date(computedAt).getTime();
  if (!Number.isFinite(at)) return true;
  return Date.now() - at > staleDays * 24 * 60 * 60 * 1000;
}
