/** C1-9 (migration 10300): ordering of pack-version changes on the web, the same order the API returns. */
import type { PackChange } from '@/api/packVersions';

export function rankPackChanges(changes: PackChange[]): PackChange[] {
  const size = (c: PackChange): number => (c.pct_change === null || c.pct_change === undefined ? -1 : Math.abs(c.pct_change));
  return [...changes].sort((x, y) => size(y) - size(x));
}

export function formatPackChange(c: PackChange): string {
  const pct = c.pct_change === null || c.pct_change === undefined ? 'n/a' : `${c.pct_change > 0 ? '+' : ''}${c.pct_change}%`;
  return `${c.path}: ${c.before ?? '—'} → ${c.after ?? '—'} (${pct})${c.major ? ' [major]' : ''}`;
}
