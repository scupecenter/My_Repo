/** C1-9 (migration 10300): presentation of a pack-version comparison. The numbers themselves come from the database (`pmo_pack_version_diff`); this only orders and counts them, so the web and the API show the same order. */

export interface PackChange {
  path: string;
  before: number | null;
  after: number | null;
  change: number | null;
  pct_change: number | null;
  major: boolean;
}

export interface PackDiff {
  pack_key: string;
  version_a: number;
  version_b: number;
  as_of_a: string | null;
  as_of_b: string | null;
  major_threshold_pct: number;
  changes: PackChange[];
}

/** Biggest absolute percent change first; a change with no percent (a zero baseline) sorts after the percent ones. */
export function rankPackChanges(changes: PackChange[]): PackChange[] {
  const size = (c: PackChange): number => (c.pct_change === null || c.pct_change === undefined ? -1 : Math.abs(c.pct_change));
  return [...changes].sort((x, y) => size(y) - size(x));
}

/** Top-5 preview beside its total; the full list is diff.changes in the same response. */
export function summarizePackDiff(diff: PackDiff): { total: number; major: number; top: PackChange[]; truncated: boolean; full_list: 'changes' } {
  const ranked = rankPackChanges(diff.changes);
  const top = ranked.slice(0, 5);
  return { total: ranked.length, major: ranked.filter((c) => c.major).length, top, truncated: ranked.length > top.length, full_list: 'changes' };
}

/** One line per change, for the mailed / exported difference report. */
export function formatPackChange(c: PackChange): string {
  const pct = c.pct_change === null || c.pct_change === undefined ? 'n/a' : `${c.pct_change > 0 ? '+' : ''}${c.pct_change}%`;
  return `${c.path}: ${c.before ?? '—'} → ${c.after ?? '—'} (${pct})${c.major ? ' [major]' : ''}`;
}
