import { z } from 'zod';
import type { ReportRun } from './reports.service';

/**
 * Join between two sources (Report Center R2/R3 add-on). The run reads the left source and the right source each through its own register list service, under the
 * caller's own grants, regions and row rules, then matches rows in memory on one column of each side (equal text, ignoring case and spaces). Nothing is read that a
 * screen would not show, and nothing is joined in the database. Right columns are added with the prefix `r_`; `left` keeps every left row, `inner` keeps matches only.
 * A left row with several matches gives several rows. The row limit of Settings > Reports caps the result.
 */
export const joinSchema = z.object({
  source: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
  left: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  right: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  type: z.enum(['inner', 'left']).default('left'),
}).strict();
export type JoinSpec = z.infer<typeof joinSchema>;

const norm = (v: unknown): string => (v === null || v === undefined ? '' : String(v)).trim().toLowerCase();
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** The joined run, or null when a key column is missing on its side (the caller answers 422). `limit` is the row limit of the settings. */
export function joinRuns(left: ReportRun, right: ReportRun, spec: JoinSpec, limit: number): ReportRun | null {
  if (!left.columns.some((c) => c.code === spec.left) || !right.columns.some((c) => c.code === spec.right)) return null;
  const index = new Map<string, Record<string, unknown>[]>();
  for (const r of right.rows) {
    const k = norm(r[spec.right]);
    if (k === '') continue;
    const list = index.get(k);
    if (list) list.push(r); else index.set(k, [r]);
  }
  const rcols = right.columns.map((c) => ({ ...c, code: `r_${c.code}`.slice(0, 40), label_en: `${right.title_en}: ${c.label_en}`, label_ar: `${right.title_ar}: ${c.label_ar}` }));
  const columns = [...left.columns, ...rcols];
  const rows: Record<string, unknown>[] = [];
  let truncated = left.truncated || right.truncated;
  const empty = Object.fromEntries(rcols.map((c) => [c.code, null]));
  outer: for (const l of left.rows) {
    const k = norm(l[spec.left]);
    const hits = k === '' ? [] : (index.get(k) ?? []);
    if (!hits.length) {
      if (spec.type === 'left') { if (rows.length >= limit) { truncated = true; break; } rows.push({ ...l, ...empty }); }
      continue;
    }
    for (const h of hits) {
      if (rows.length >= limit) { truncated = true; break outer; }
      rows.push({ ...l, ...Object.fromEntries(right.columns.map((c, i) => [rcols[i]!.code, h[c.code] ?? null])) });
    }
  }
  const by = left.params.group_by;
  const numeric = columns.filter((c) => c.kind === 'number').map((c) => c.code);
  const groups = new Map<string, { key: string; label: string; count: number; sums: Record<string, number> }>();
  const totals = { count: rows.length, sums: Object.fromEntries(numeric.map((c) => [c, 0])) as Record<string, number> };
  for (const r of rows) {
    const gk = String(r[by] ?? '');
    const g = groups.get(gk) ?? { key: gk, label: gk || '-', count: 0, sums: Object.fromEntries(numeric.map((c) => [c, 0])) as Record<string, number> };
    g.count++;
    for (const c of numeric) {
      const v = num(r[c]);
      if (v !== null) { g.sums[c] = (g.sums[c] ?? 0) + v; totals.sums[c] = (totals.sums[c] ?? 0) + v; }
    }
    groups.set(gk, g);
  }
  const list = [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return {
    ...left,
    title_en: `${left.title_en} + ${right.title_en}`, title_ar: `${left.title_ar} + ${right.title_ar}`,
    columns, rows, truncated, groups: list, totals, chart: { type: 'bar', series: list.map((g) => ({ label: g.label, value: g.count })) },
  };
}
