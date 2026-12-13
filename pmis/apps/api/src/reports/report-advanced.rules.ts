import { z } from 'zod';

/**
 * Report Center advanced points (migration 11710): the genuinely new layer over
 * the ready reports of 10810. What already exists is not rebuilt here:
 * certification/lineage/quality status (10321), settings/source index/library
 * (9906), scheduling/alerts (0896/0900), saved-view calculated fields (10262),
 * schedule subscriptions (10303), per-user layouts (10101) and layout
 * templates/print preview (10322) keep their own carriers.
 *
 * ADR 0016 section 7 still holds: no public report link and no drag-and-drop
 * designer. Calculated fields here are a visual builder only — the user picks
 * a column, an operator and a column or a constant from lists; the stored
 * form is the small allow-listed tree below. There is no free formula text,
 * no SQL and no access outside the rows the run already read under the
 * caller's own grants.
 */

export const CALC_OPS = ['add', 'sub', 'mul', 'div', 'pct', 'avg', 'min', 'max', 'coalesce'] as const;
export type CalcOp = (typeof CALC_OPS)[number];

export type CalcOperand =
  | { kind: 'column'; code: string }
  | { kind: 'const'; value: number }
  | { kind: 'expr'; op: CalcOp; left: CalcOperand; right: CalcOperand };

const operandSchema: z.ZodType<CalcOperand> = z.lazy(() =>
  z.union([
    z.object({ kind: z.literal('column'), code: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/) }).strict(),
    z.object({ kind: z.literal('const'), value: z.number().finite().min(-1e12).max(1e12) }).strict(),
    z.object({ kind: z.literal('expr'), op: z.enum(CALC_OPS), left: operandSchema, right: operandSchema }).strict(),
  ]),
);

export const calculatedFieldSchema = z.object({
  code: z.string().regex(/^calc_[a-z][a-z0-9_]{0,59}$/),
  label_en: z.string().trim().min(1).max(80),
  label_ar: z.string().trim().min(1).max(80),
  op: z.enum(CALC_OPS),
  left: operandSchema,
  right: operandSchema,
  decimals: z.number().int().min(0).max(6).default(2),
}).strict();
export type CalculatedField = z.infer<typeof calculatedFieldSchema>;
export const calculatedFieldsSchema = z.array(calculatedFieldSchema).max(20);

/** One saved layout: the same column order/visibility/view everywhere. */
export const reportLayoutSchema = z.object({
  view: z.enum(['table', 'cards', 'grouped', 'chart']).optional(),
  columns: z.array(z.object({
    code: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/),
    visible: z.boolean().default(true),
    width: z.number().int().min(40).max(600).optional(),
  }).strict()).max(60).optional(),
  orientation: z.enum(['portrait', 'landscape']).default('landscape'),
  paper: z.enum(['A4', 'A3', 'Letter']).default('A4'),
  show_totals: z.boolean().default(true),
  show_as_of: z.boolean().default(true),
  repeat_header: z.boolean().default(true),
}).strict();
export type ReportLayout = z.infer<typeof reportLayoutSchema>;

export interface AdvancedSettings {
  calculated_enabled: boolean;
  max_calculated_fields: number;
  compare_enabled: boolean;
  compare_max_rows: number;
  packs_enabled: boolean;
  max_packs_per_owner: number;
  max_pack_sections: number;
  layout_consistency_enabled: boolean;
  performance_enabled: boolean;
  performance_retention_days: number;
  slow_run_ms: number;
  unused_days: number;
}
export const ADVANCED_DEFAULTS: AdvancedSettings = {
  calculated_enabled: false,
  max_calculated_fields: 20,
  compare_enabled: true,
  compare_max_rows: 5000,
  packs_enabled: false,
  max_packs_per_owner: 30,
  max_pack_sections: 20,
  layout_consistency_enabled: true,
  performance_enabled: true,
  performance_retention_days: 180,
  slow_run_ms: 3000,
  unused_days: 90,
};
export const advancedSettingsSchema = z.object({
  calculated_enabled: z.boolean(),
  max_calculated_fields: z.number().int().min(1).max(20),
  compare_enabled: z.boolean(),
  compare_max_rows: z.number().int().min(100).max(5000),
  packs_enabled: z.boolean(),
  max_packs_per_owner: z.number().int().min(1).max(200),
  max_pack_sections: z.number().int().min(1).max(50),
  layout_consistency_enabled: z.boolean(),
  performance_enabled: z.boolean(),
  performance_retention_days: z.number().int().min(7).max(3650),
  slow_run_ms: z.number().int().min(100).max(120000),
  unused_days: z.number().int().min(1).max(3650),
}).strict();

type Col = { code: string; label_en: string; label_ar: string; kind: 'text' | 'number' | 'date' };
type Row = Record<string, unknown>;
export interface RunLike {
  key: string; as_of: string; columns: Col[]; rows: Row[]; truncated: boolean;
  groups: { key: string; label: string; count: number; sums: Record<string, number> }[];
  totals: { count: number; sums: Record<string, number> };
  chart: { type: 'bar'; series: { label: string; value: number }[] };
  [k: string]: unknown;
}

function operandColumns(o: CalcOperand, out: string[] = []): string[] {
  if (o.kind === 'column') out.push(o.code);
  if (o.kind === 'expr') { operandColumns(o.left, out); operandColumns(o.right, out); }
  return out;
}
function operandDepth(o: CalcOperand): number {
  return o.kind === 'expr' ? 1 + Math.max(operandDepth(o.left), operandDepth(o.right)) : 0;
}

/** A field is valid only over numeric columns the run already has (or an earlier calculated field). */
export function calculatedFieldProblem(fields: CalculatedField[], columns: Col[], maxFields: number): string | null {
  if (fields.length > maxFields) return `At most ${maxFields} calculated fields.`;
  const numeric = new Set(columns.filter((c) => c.kind === 'number').map((c) => c.code));
  const seen = new Set<string>();
  for (const f of fields) {
    if (seen.has(f.code) || columns.some((c) => c.code === f.code)) return `Duplicate calculated field ${f.code}.`;
    if (operandDepth(f.left) > 3 || operandDepth(f.right) > 3) return `Calculated field ${f.code} is nested too deeply.`;
    for (const code of [...operandColumns(f.left), ...operandColumns(f.right)]) {
      if (!numeric.has(code)) return `Calculated field ${f.code} reads ${code}, which is not a numeric column of this report.`;
    }
    seen.add(f.code);
    numeric.add(f.code);
  }
  return null;
}

function operandValue(o: CalcOperand, row: Row): number | null {
  if (o.kind === 'const') return o.value;
  if (o.kind === 'column') {
    const v = row[o.code];
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return applyOp(o.op, operandValue(o.left, row), operandValue(o.right, row));
}
function applyOp(op: CalcOp, a: number | null, b: number | null): number | null {
  if (op === 'coalesce') return a ?? b;
  if (a === null || b === null) return null;
  switch (op) {
    case 'add': return a + b;
    case 'sub': return a - b;
    case 'mul': return a * b;
    case 'div': return b === 0 ? null : a / b;
    case 'pct': return b === 0 ? null : (a / b) * 100;
    case 'avg': return (a + b) / 2;
    case 'min': return Math.min(a, b);
    case 'max': return Math.max(a, b);
  }
}

/** Evaluate the visual-builder fields over the rows already read; totals and group sums follow. */
export function applyCalculatedFields<T extends RunLike>(run: T, fields: CalculatedField[]): T {
  if (!fields.length) return run;
  const rows = run.rows.map((r) => {
    const out = { ...r };
    for (const f of fields) {
      const v = applyOp(f.op, operandValue(f.left, out), operandValue(f.right, out));
      out[f.code] = v === null ? null : Number(v.toFixed(f.decimals));
    }
    return out;
  });
  const columns = [...run.columns, ...fields.map((f): Col => ({ code: f.code, label_en: f.label_en, label_ar: f.label_ar, kind: 'number' }))];
  const totals = { count: run.totals.count, sums: { ...run.totals.sums } };
  for (const f of fields) totals.sums[f.code] = rows.reduce((s, r) => s + (typeof r[f.code] === 'number' ? (r[f.code] as number) : 0), 0);
  // Group sums need the grouping key of each row; the run's groups carry it as `key`
  // and rows carry it under the group_by column, which the caller passes via params.
  const by = (run.params as { group_by?: string } | undefined)?.group_by;
  const groups = run.groups.map((g) => {
    const sums = { ...g.sums };
    for (const f of fields) {
      sums[f.code] = by
        ? rows.filter((r) => String(r[by] ?? '') === g.key).reduce((s, r) => s + (typeof r[f.code] === 'number' ? (r[f.code] as number) : 0), 0)
        : 0;
    }
    return { ...g, sums };
  });
  return { ...run, columns, rows, totals, groups };
}

/** The visible columns of a layout, in layout order; unknown codes are dropped, new columns append. */
export function layoutColumns(columns: Col[], layout?: ReportLayout): Col[] {
  if (!layout?.columns?.length) return columns;
  const byCode = new Map(columns.map((c) => [c.code, c]));
  const out: Col[] = [];
  const named = new Set<string>();
  for (const item of layout.columns) {
    named.add(item.code);
    const col = byCode.get(item.code);
    if (col && item.visible) out.push(col);
  }
  for (const col of columns) if (!named.has(col.code)) out.push(col);
  return out.length ? out : columns;
}

/**
 * The consistency descriptor: one hash over view, visible columns (order and
 * width), paper/orientation, totals/as-of switches and calculated fields.
 * Screen, print, CSV export and a schedule payload all carry this same
 * descriptor, so a saved layout prints and exports exactly as it was saved.
 */
export function layoutDescriptor(layout: ReportLayout | undefined, columns: Col[], fields: CalculatedField[] = []): {
  hash: string; view: string; columns: string[]; orientation: string; paper: string;
  show_totals: boolean; show_as_of: boolean; repeat_header: boolean; calculated: string[];
} {
  const visible = layoutColumns(columns, layout);
  const body = {
    view: layout?.view ?? 'table',
    columns: visible.map((c) => c.code),
    widths: (layout?.columns ?? []).filter((c) => c.visible).map((c) => `${c.code}:${c.width ?? ''}`),
    orientation: layout?.orientation ?? 'landscape',
    paper: layout?.paper ?? 'A4',
    show_totals: layout?.show_totals ?? true,
    show_as_of: layout?.show_as_of ?? true,
    repeat_header: layout?.repeat_header ?? true,
    calculated: fields.map((f) => f.code),
  };
  let h = 0x811c9dc5;
  const text = JSON.stringify(body);
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return {
    hash: h.toString(16).padStart(8, '0'), view: body.view, columns: body.columns,
    orientation: body.orientation, paper: body.paper, show_totals: body.show_totals,
    show_as_of: body.show_as_of, repeat_header: body.repeat_header, calculated: body.calculated,
  };
}

/** Apply a layout to a run: columns are ordered/filtered once, for every output. */
export function applyLayout<T extends RunLike>(run: T, layout: ReportLayout | undefined, fields: CalculatedField[] = []): T & {
  layout: ReturnType<typeof layoutDescriptor>;
  consistency: { screen: string; print: string; export: string; schedule: string };
} {
  const descriptor = layoutDescriptor(layout, run.columns, fields);
  const columns = layoutColumns(run.columns, layout);
  return {
    ...run, columns, layout: descriptor,
    consistency: { screen: descriptor.hash, print: descriptor.hash, export: descriptor.hash, schedule: descriptor.hash },
  };
}

export interface RunDiff {
  key_column: string;
  added: Row[]; removed: Row[];
  changed: { key: string; changes: { column: string; before: unknown; after: unknown }[] }[];
  unchanged: number;
  totals_delta: { count: number; sums: Record<string, number> };
  groups_delta: { key: string; label: string; before: number; after: number; delta: number }[];
  truncated: boolean;
}

/** Compare two runs of one report (two periods or two parameter sets), row by row on a key column. */
export function diffRuns(before: RunLike, after: RunLike, keyColumn = 'site_code'): RunDiff {
  const keyOf = (r: Row) => String(r[keyColumn] ?? r.id ?? '');
  const bMap = new Map(before.rows.map((r) => [keyOf(r), r]));
  const aMap = new Map(after.rows.map((r) => [keyOf(r), r]));
  const added = after.rows.filter((r) => !bMap.has(keyOf(r)));
  const removed = before.rows.filter((r) => !aMap.has(keyOf(r)));
  const changed: RunDiff['changed'] = [];
  let unchanged = 0;
  const codes = [...new Set([...before.columns, ...after.columns].map((c) => c.code))];
  for (const [key, a] of aMap) {
    const b = bMap.get(key);
    if (!b) continue;
    const changes = codes
      .filter((code) => String(b[code] ?? '') !== String(a[code] ?? ''))
      .map((code) => ({ column: code, before: b[code] ?? null, after: a[code] ?? null }));
    if (changes.length) changed.push({ key, changes }); else unchanged++;
  }
  const sums: Record<string, number> = {};
  for (const code of new Set([...Object.keys(before.totals.sums), ...Object.keys(after.totals.sums)])) {
    sums[code] = (after.totals.sums[code] ?? 0) - (before.totals.sums[code] ?? 0);
  }
  const gKeys = new Map<string, string>();
  for (const g of [...before.groups, ...after.groups]) gKeys.set(g.key, g.label);
  const groups_delta = [...gKeys].map(([key, label]) => {
    const b = before.groups.find((g) => g.key === key)?.count ?? 0;
    const a = after.groups.find((g) => g.key === key)?.count ?? 0;
    return { key, label, before: b, after: a, delta: a - b };
  }).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta) || x.label.localeCompare(y.label));
  return {
    key_column: keyColumn, added, removed, changed, unchanged,
    totals_delta: { count: after.totals.count - before.totals.count, sums },
    groups_delta, truncated: before.truncated || after.truncated,
  };
}

export const packSectionSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/),
  title_en: z.string().trim().min(1).max(120),
  title_ar: z.string().trim().min(1).max(120),
  report_key: z.string().min(1).max(60).nullable().default(null),
  narrative: z.string().trim().max(4000).optional(),
  required: z.boolean().default(false),
  params: z.object({
    region_id: z.number().int().min(1).max(99).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    group_by: z.enum(['state', 'region', 'record_type', 'site_code']).optional(),
    layout: reportLayoutSchema.optional(),
    calculated_fields: calculatedFieldsSchema.optional(),
  }).strict().optional(),
}).strict();
export type PackSection = z.infer<typeof packSectionSchema>;
export const packSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80),
  name_ar: z.string().trim().max(80).optional(),
  sections: z.array(packSectionSchema).min(1).max(50),
  shared: z.boolean().optional(),
}).strict();

export function packProblem(sections: PackSection[], maxSections: number): string | null {
  if (sections.length > maxSections) return `At most ${maxSections} sections in a pack.`;
  const seen = new Set<string>();
  for (const s of sections) {
    if (seen.has(s.key)) return `Duplicate pack section ${s.key}.`;
    seen.add(s.key);
    if (!s.report_key && !(s.narrative ?? '').trim()) return `Pack section ${s.key} needs a report or a narrative.`;
  }
  return null;
}

/** Classify one report's performance row for the analytics surface. */
export function performanceFlags(row: { runs: number; p95_ms: number | null; failures: number; last_run_at: string | null }, cfg: AdvancedSettings, now = Date.now()): string[] {
  const flags: string[] = [];
  if (row.p95_ms !== null && row.p95_ms > cfg.slow_run_ms) flags.push('slow');
  if (row.failures > 0) flags.push('failing');
  if (!row.last_run_at || now - new Date(row.last_run_at).getTime() > cfg.unused_days * 86400000) flags.push('unused');
  return flags;
}
