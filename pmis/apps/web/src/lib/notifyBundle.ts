/**
 * GAP2-04: fold repeated notices. Notices of the same kind about the same record (the same entity, or the same link when there is no entity) that
 * fall within `windowHours` of the newest one of their row are shown as one row with a count. The newest notice leads. Nothing is stored or deleted:
 * every notice stays in the Inbox and the list, only the bell shows the folded row. The list order (newest first) is kept by the leading notice.
 */
export interface BundleRow { id: string; kind: string; read_at?: string | null; created_at?: string; link?: string | null; entity_type?: string | null; entity_id?: string | null }
export interface BundleSettings { enabled: boolean; min_count: number; window_hours: number; mark_all_on_open: boolean }
export const BUNDLE_DEFAULTS: BundleSettings = { enabled: false, min_count: 3, window_hours: 24, mark_all_on_open: true };
export interface Bundle<T extends BundleRow> { head: T; members: T[]; count: number; unread: number }

const keyOf = (x: BundleRow): string | null => {
  if (x.entity_type && x.entity_id) return `${x.kind}|e|${x.entity_type}|${x.entity_id}`;
  if (x.link) return `${x.kind}|l|${x.link}`;
  return null;
};
const at = (x: BundleRow): number | null => { const t = x.created_at ? Date.parse(x.created_at) : Number.NaN; return Number.isNaN(t) ? null : t; };

/** Rows in, rows out: a bundle of one is a plain row. Order of the input is kept. */
export function bundleNotifications<T extends BundleRow>(rows: T[], cfg: BundleSettings = BUNDLE_DEFAULTS): Bundle<T>[] {
  const single = (x: T): Bundle<T> => ({ head: x, members: [x], count: 1, unread: x.read_at ? 0 : 1 });
  if (!cfg.enabled) return rows.map(single);
  const win = Math.max(1, cfg.window_hours) * 3_600_000;
  const out: Bundle<T>[] = [];
  const open = new Map<string, Bundle<T>>();
  for (const x of rows) {
    const k = keyOf(x);
    const ts = at(x);
    const b = k ? open.get(k) : undefined;
    const lead = b ? at(b.head) : null;
    if (b && ts !== null && lead !== null && Math.abs(lead - ts) <= win) {
      b.members.push(x); b.count += 1; if (!x.read_at) b.unread += 1;
      continue;
    }
    const nb = single(x);
    out.push(nb);
    if (k) open.set(k, nb);
  }
  // a group below the minimum is unfolded again; the input order is kept for every row
  const folded = new Map<string, Bundle<T>>();
  for (const b of out) if (b.count >= Math.max(2, cfg.min_count)) for (const m of b.members) folded.set(m.id, b);
  const seen = new Set<Bundle<T>>();
  const res: Bundle<T>[] = [];
  for (const x of rows) {
    const b = folded.get(x.id);
    if (!b) { res.push(single(x)); continue; }
    if (!seen.has(b)) { seen.add(b); res.push(b); }
  }
  return res;
}
