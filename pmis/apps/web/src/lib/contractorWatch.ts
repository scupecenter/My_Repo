/**
 * GAP2-07: the contractor watchlist. One row per company that needs attention, built from what the Contractors screens already read: the document
 * compliance of the company (expired, expiring, missing) and its score (total, late tasks). A flag is raised by the settings: a score below the limit, late
 * tasks at or above the limit, expired documents always, expiring and missing documents when included. Nothing is stored or sent.
 */
export interface WatchSettings { enabled: boolean; include_expiring: boolean; include_missing: boolean; min_score: number; min_late_tasks: number; show_ok: boolean }
export const WATCH_DEFAULTS: WatchSettings = { enabled: true, include_expiring: true, include_missing: true, min_score: 60, min_late_tasks: 3, show_ok: false };
export interface WatchCompliance { party_id: string; status: 'expired' | 'missing' | 'expiring' | 'ok'; expired: number; expiring: number; missing: number; valid: number }
export interface WatchScore { party_id: string; name: string; total: number | null; flow?: { late_tasks?: number; late_days?: number } }
export type WatchFlag = 'expired' | 'expiring' | 'missing' | 'low_score' | 'late_tasks';
export interface WatchRow { party_id: string; name: string; score: number | null; lateTasks: number; expired: number; expiring: number; missing: number; flags: WatchFlag[]; severity: number }

const WEIGHT: Record<WatchFlag, number> = { expired: 100, low_score: 40, late_tasks: 30, missing: 20, expiring: 10 };

export function buildWatchlist(compliance: WatchCompliance[], scores: WatchScore[], cfg: WatchSettings = WATCH_DEFAULTS): WatchRow[] {
  if (!cfg.enabled) return [];
  const comp = new Map(compliance.map((c) => [c.party_id, c]));
  const ids = new Set<string>([...comp.keys(), ...scores.map((s) => s.party_id)]);
  const byScore = new Map(scores.map((s) => [s.party_id, s]));
  const rows: WatchRow[] = [];
  for (const id of ids) {
    const c = comp.get(id), s = byScore.get(id);
    const flags: WatchFlag[] = [];
    if (c && c.expired > 0) flags.push('expired');
    if (c && cfg.include_expiring && c.expiring > 0) flags.push('expiring');
    if (c && cfg.include_missing && c.missing > 0) flags.push('missing');
    if (s && s.total !== null && s.total < cfg.min_score) flags.push('low_score');
    const late = s?.flow?.late_tasks ?? 0;
    if (cfg.min_late_tasks > 0 && late >= cfg.min_late_tasks) flags.push('late_tasks');
    if (!flags.length && !cfg.show_ok) continue;
    rows.push({ party_id: id, name: s?.name ?? id, score: s?.total ?? null, lateTasks: late, expired: c?.expired ?? 0, expiring: c?.expiring ?? 0, missing: c?.missing ?? 0, flags, severity: flags.reduce((a, f) => a + WEIGHT[f], 0) });
  }
  return rows.sort((a, b) => b.severity - a.severity || a.name.localeCompare(b.name));
}

/** The list as CSV text (quoted, with a header), for the export button. */
export function watchCsv(rows: WatchRow[], head: string[]): string {
  const q = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [head.map(q).join(','), ...rows.map((r) => [r.name, r.score, r.lateTasks, r.expired, r.expiring, r.missing, r.flags.join(' ')].map(q).join(','))].join('\n');
}
