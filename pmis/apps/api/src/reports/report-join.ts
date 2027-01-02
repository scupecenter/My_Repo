import { z } from 'zod';
import type { ReportBy } from './report-catalogue';
import type { BoardPackSettings } from './board-pack.rules';
import type { RunQuality } from './report-advanced.rules';

/**
 * Join between two sources (Report Center). The run reads the left source and the right source each through its own register list service, under the
 * caller's own grants, regions and row rules, then matches rows in memory on one column of each side (equal text, ignoring case and spaces). Nothing is read that a
 * screen would not show, and nothing is joined in the database. Right columns are added with the prefix `r_`; `left` keeps every left row, `inner` keeps matches only.
 * A left row with several matches gives several rows. The run row cap (5000) caps the result.
 */
const joinKey = z.object({
  left: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  right: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
}).strict();
export const joinSchema = z.object({
  source: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
  left: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  right: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  // ISO-DEEP-E-PROB-04: optional extra key pairs (multi-column join); left/right stay the first pair.
  keys: z.array(joinKey).optional(),
  type: z.enum(['inner', 'left']).default('left'),
}).strict();
export type JoinSpec = z.infer<typeof joinSchema>;

type Col = { code: string; label_en: string; label_ar: string; kind: 'text' | 'number' | 'date' };
export interface ReportRun {
  key: string; title_en: string; title_ar: string; as_of: string; freshness: 'live' | 'cached';
  params: { region_id: number | null; from: string | null; to: string | null; company_id: string | null; group_by: ReportBy };
  columns: Col[]; rows: Record<string, unknown>[]; truncated: boolean;
  groups: { key: string; label: string; count: number; sums: Record<string, number> }[];
  totals: { count: number; sums: Record<string, number> };
  chart: { type: 'bar'; series: { label: string; value: number }[] };
  warnings?: string[];
  layout: ReturnType<typeof import('./report-advanced.rules').layoutDescriptor>;
  consistency: { screen: string; print: string; pdf: string; xlsx: string; csv: string; export: string; schedule: string };
  definition_version?: number | null;
  board_pack?: {
    settings: BoardPackSettings; complete: boolean; missing_required: string[];
    sections: { key: string; report_key: string | null; title_en: string; title_ar: string;
      required: boolean; present: boolean; narrative?: string; error?: string;
      run?: { key: string; title_en: string; title_ar: string; as_of: string; totals: { count: number; sums: Record<string, number> }; truncated: boolean } }[];
  };
  cache?: { hit: boolean; key: string; expires_at: string | null; budget_exceeded: boolean };
  /** Present only on a cursor-paged run: rows is one page, totals/groups cover the full filtered set, next_cursor resumes. */
  page?: { total: number; returned: number; page_size: number; next_cursor: string | null };
  quality?: RunQuality;
}

const norm = (v: unknown): string => (v === null || v === undefined ? '' : String(v)).trim().toLowerCase();
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** Groups, totals and chart series of one run, computed once for every source kind. */
export function groupRows(columns: Col[], rows: Record<string, unknown>[], by: string) {
  const agg = createRowAggregator(columns, by);
  for (const r of rows) agg.add(r);
  return agg.finish();
}

/**
 * Streaming form of groupRows: feed rows one by one (cursor pages of a register
 * read) and keep only group state, never the whole row set. Same numbers.
 */
export function createRowAggregator(columns: Col[], by: string) {
  const numeric = columns.filter((c) => c.kind === 'number').map((c) => c.code);
  const groups = new Map<string, { key: string; label: string; count: number; sums: Record<string, number> }>();
  const totals = { count: 0, sums: Object.fromEntries(numeric.map((c) => [c, 0])) as Record<string, number> };
  return {
    add(r: Record<string, unknown>): void {
      totals.count++;
      const gk = String(r[by] ?? '');
      const g = groups.get(gk) ?? { key: gk, label: gk || '-', count: 0, sums: Object.fromEntries(numeric.map((c) => [c, 0])) as Record<string, number> };
      g.count++;
      for (const c of numeric) {
        const v = num(r[c]);
        if (v !== null) { g.sums[c] = (g.sums[c] ?? 0) + v; totals.sums[c] = (totals.sums[c] ?? 0) + v; }
      }
      groups.set(gk, g);
    },
    finish() {
      const list = [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
      return { groups: list, totals, chart: { type: 'bar' as const, series: list.map((g) => ({ label: g.label, value: g.count })) } };
    },
  };
}

/** Resumable report-run cursor: the offset of the next row in the same filtered, ordered run. No count cap. */
export function encodeReportCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ v: 1, o: offset }), 'utf8').toString('base64url');
}
export function decodeReportCursor(cursor: string): number | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { v?: unknown; o?: unknown };
    return parsed.v === 1 && typeof parsed.o === 'number' && Number.isInteger(parsed.o) && parsed.o >= 0 ? parsed.o : null;
  } catch { return null; }
}

/** The joined run, or null when a key column is missing on its side (the caller answers 422). `limit` is the row limit of the settings. */
export function joinRuns(left: ReportRun, right: ReportRun, spec: JoinSpec, limit: number): ReportRun | null {
  const pairs = [{ left: spec.left, right: spec.right }, ...(spec.keys ?? [])];
  if (pairs.some((p) => !left.columns.some((c) => c.code === p.left) || !right.columns.some((c) => c.code === p.right))) return null;
  const keyOf = (row: Record<string, unknown>, side: 'left' | 'right'): string => pairs.map((p) => norm(row[p[side]])).join('\u0001');
  const index = new Map<string, Record<string, unknown>[]>();
  let duplicatedKeys = 0;
  for (const r of right.rows) {
    const k = keyOf(r, 'right');
    if (pairs.some((p) => norm(r[p.right]) === '')) continue;
    const list = index.get(k);
    if (list) { if (list.length === 1) duplicatedKeys++; list.push(r); } else index.set(k, [r]);
  }
  const rcols = right.columns.map((c) => ({ ...c, code: `r_${c.code}`.slice(0, 40), label_en: `${right.title_en}: ${c.label_en}`, label_ar: `${right.title_ar}: ${c.label_ar}` }));
  const columns = [...left.columns, ...rcols];
  const rows: Record<string, unknown>[] = [];
  let truncated = left.truncated || right.truncated;
  const empty = Object.fromEntries(rcols.map((c) => [c.code, null]));
  outer: for (const l of left.rows) {
    const k = keyOf(l, 'left');
    const hits = pairs.some((p) => norm(l[p.left]) === '') ? [] : (index.get(k) ?? []);
    if (!hits.length) {
      if (spec.type === 'left') { if (rows.length >= limit) { truncated = true; break; } rows.push({ ...l, ...empty }); }
      continue;
    }
    for (const h of hits) {
      if (rows.length >= limit) { truncated = true; break outer; }
      rows.push({ ...l, ...Object.fromEntries(right.columns.map((c, i) => [rcols[i]!.code, h[c.code] ?? null])) });
    }
  }
  return {
    ...left,
    title_en: `${left.title_en} + ${right.title_en}`, title_ar: `${left.title_ar} + ${right.title_ar}`,
    columns, rows, truncated, ...groupRows(columns, rows, left.params.group_by),
    // ISO-DEEP-E-PROB-04: warn instead of silently multiplying rows on duplicated right keys.
    ...(duplicatedKeys > 0 ? { warnings: [`join_row_multiplication:${duplicatedKeys}`] } : {}),
  };
}
