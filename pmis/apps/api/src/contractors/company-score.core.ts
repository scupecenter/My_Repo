import { emptyFlow, scoreOf, type CustomFactor, type Flow, type ManualAdjustment, type PerfRow, type ScoreConfig } from './company-score.engine';

/**
 * The pure steps of the company score that the live screens (K5) and the automatic month-end freeze (K7b) share, so the frozen score is the score the screen shows
 * for the same data. Nothing here reads the database.
 */

/** The flow inputs of one company on one site: the SLA tasks of the company there, grouped. */
export interface SiteAgg {
  party_id: string; site_id: string; tasks: number; late_tasks: number; late_days: number;
  start: string | null; assigned: string | Date | null; access: string | null;
}

const day = (d: string | Date) => Math.floor(new Date(d).getTime() / 86400000);

/** Groups SLA task rows (one per task) into the per company and site aggregates `flowsOf` reads. */
export function aggregateTasks(
  tasks: { id: string; site_id: string; party_id: string; start: string | null; late: number }[],
  accessBy: Map<string, string>, assignedBy: Map<string, Date>,
): SiteAgg[] {
  const out = new Map<string, SiteAgg>();
  for (const t of tasks) {
    const k = `${t.party_id}|${t.site_id}`;
    const cur = out.get(k) ?? { party_id: t.party_id, site_id: t.site_id, tasks: 0, late_tasks: 0, late_days: 0, start: null, assigned: null, access: accessBy.get(t.site_id) ?? null };
    cur.tasks += 1;
    if (t.late > 0) { cur.late_tasks += 1; cur.late_days += t.late; }
    if (t.start && (cur.start === null || day(t.start) < day(cur.start))) cur.start = t.start;
    const as = assignedBy.get(t.id);
    if (as && (cur.assigned === null || day(as) < day(cur.assigned))) cur.assigned = as;
    out.set(k, cur);
  }
  return [...out.values()];
}

/** The flow of every company: task counts, lateness, days from site access to start and from assignment to access, PO value and the penalty rate. */
export function flowsOf(sites: SiteAgg[], po: { party_id: string; v: string }[], cfg: ScoreConfig, thresholds: unknown): Map<string, Flow> {
  const out = new Map<string, Flow>();
  const get = (id: string) => out.get(id) ?? (out.set(id, emptyFlow()), out.get(id)!);
  const today = day(new Date());
  const toStart = new Map<string, number[]>();
  const toAccess = new Map<string, number[]>();
  for (const s of sites) {
    const f = get(s.party_id);
    f.tasks += s.tasks; f.late_tasks += s.late_tasks; f.late_days += s.late_days;
  }
  for (const s of sites) {
    if (!s.access) continue; // no access date: this site says nothing about the company
    const a = day(s.access);
    const f = get(s.party_id);
    f.sites += 1;
    const start = s.start === null ? null : day(s.start);
    const assigned = s.assigned === null ? null : day(s.assigned);
    const wait = start === null ? today - a : Math.max(0, start - a);
    if (wait <= cfg.grace_days) f.started_in_time += 1;
    if (start !== null) toStart.set(s.party_id, [...(toStart.get(s.party_id) ?? []), wait]);
    if (assigned !== null) toAccess.set(s.party_id, [...(toAccess.get(s.party_id) ?? []), Math.max(0, a - assigned)]);
  }
  const avg = (xs: number[] | undefined) => (xs?.length ? Math.round((xs.reduce((p, c) => p + c, 0) / xs.length) * 10) / 10 : null);
  for (const [id, f] of out) { f.avg_days_access_to_start = avg(toStart.get(id)); f.avg_days_assigned_to_access = avg(toAccess.get(id)); }
  for (const r of po) if (out.has(r.party_id)) out.get(r.party_id)!.po_value = Number(r.v);
  const pen = (thresholds as { penalty?: { rate_per_day?: number; currency?: string; overrides?: Record<string, number | { rate_per_day?: number }> } } | null)?.penalty;
  if (pen && typeof pen.rate_per_day === 'number') {
    for (const [id, f] of out) {
      const o = pen.overrides?.[id];
      const rate = typeof o === 'number' ? o : o && typeof o.rate_per_day === 'number' ? o.rate_per_day : pen.rate_per_day;
      f.rate_per_day = rate;
      f.currency = pen.currency ?? null;
    }
  }
  return out;
}

/** The score of each company (or one) from the report rows, the flows, the manual adjustments and the custom factors. */
export function scoreRows(rows: PerfRow[], flows: Map<string, Flow>, cfg: ScoreConfig, adjustments: ManualAdjustment[], custom: CustomFactor[], party: string | null = null) {
  return rows.filter((r) => !party || r.party_id === party)
    .map((r) => scoreOf(r, flows.get(r.party_id) ?? emptyFlow(), cfg, adjustments.find((a) => a.party_id === r.party_id) ?? null, custom));
}

/** The rows to freeze: every company, best first, with its rank. */
export function rankedRows(items: ReturnType<typeof scoreRows>) {
  const sorted = [...items].sort((x, y) => (y.total ?? -1) - (x.total ?? -1) || x.name.localeCompare(y.name));
  const ranked = sorted.filter((i) => i.total !== null).length;
  return sorted.map((i, n) => ({ party_id: i.party_id, total: i.total, base: i.base, rank: i.total === null ? null : n + 1, rank_of: ranked, factors: i.factors, adjustment: i.adjustment }));
}
