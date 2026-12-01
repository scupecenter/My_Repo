import { z } from 'zod';
import type { ReportRun } from './reports.service';

/**
 * Calculated columns and colour rules of a report (Report Center R4). Both are options of a run, so the page, the PDF, Word, Excel, the email snapshot and a schedule
 * all show the same figures. They only read the numbers a run already holds: nothing is read from the register again, so no grant or region rule is touched.
 * A calculated column combines two number columns of the report (add, subtract, multiply, divide, or percent = a / b x 100). A colour rule paints the cells of one
 * column red, amber or green when the cell meets a comparison. A divide by zero, or a missing number, gives an empty cell.
 */
export const CALC_OPS = ['add', 'sub', 'mul', 'div', 'pct'] as const;
export const COLOURS = ['red', 'amber', 'green'] as const;
const code = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

export const calcSchema = z.object({
  label_en: z.string().trim().min(1).max(60),
  label_ar: z.string().trim().max(60).optional(),
  op: z.enum(CALC_OPS),
  a: code,
  b: code,
}).strict();
export const colourSchema = z.object({
  column: code,
  op: z.enum(['gt', 'gte', 'lt', 'lte', 'eq']),
  value: z.number().finite().min(-1e12).max(1e12),
  colour: z.enum(COLOURS),
}).strict();
export const canvasItemSchema = z.object({ code, width: z.enum(['narrow', 'normal', 'wide']).default('normal') }).strict();
export type CanvasItem = z.infer<typeof canvasItemSchema>;
export const layoutShape = {
  canvas: z.array(canvasItemSchema).max(40).optional(),
  calc: z.array(calcSchema).max(5).optional(),
  colours: z.array(colourSchema).max(10).optional(),
  /** Sort the rows by one column of the report (R-sort, 0.15.1700). */
  sort_by: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/).optional(),
  sort_dir: z.enum(['asc', 'desc']).optional(),
};
export type Calc = z.infer<typeof calcSchema>;
export type ColourRule = z.infer<typeof colourSchema>;
export type CellColour = { row: number; column: string; colour: (typeof COLOURS)[number] };

function combine(op: Calc['op'], a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  const v = op === 'add' ? a + b : op === 'sub' ? a - b : op === 'mul' ? a * b : op === 'div' ? (b === 0 ? NaN : a / b) : (b === 0 ? NaN : (a / b) * 100);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
}
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** Adds the calculated columns (codes `calc_1`..`calc_5`) to the columns, rows, groups and totals, and the colour rules to `cell_colours`. A rule or column naming a column the report does not have is ignored. */
export function applyLayout(run: ReportRun, calc: Calc[] = [], colours: ColourRule[] = []): ReportRun {
  if (!calc.length && !colours.length) return run;
  const numeric = new Set(run.columns.filter((c) => c.kind === 'number').map((c) => c.code));
  const added: { code: string; c: Calc }[] = [];
  calc.forEach((c, i) => { if (numeric.has(c.a) && numeric.has(c.b)) added.push({ code: `calc_${i + 1}`, c }); });
  const out: ReportRun = {
    ...run,
    columns: [...run.columns, ...added.map(({ code: k, c }) => ({ code: k, label_en: c.label_en, label_ar: c.label_ar || c.label_en, kind: 'number' as const }))],
    rows: run.rows.map((r) => ({ ...r, ...Object.fromEntries(added.map(({ code: k, c }) => [k, combine(c.op, num(r[c.a]), num(r[c.b]))])) })),
    groups: run.groups.map((g) => ({ ...g, sums: { ...g.sums, ...Object.fromEntries(added.map(({ code: k, c }) => [k, combine(c.op, g.sums[c.a] ?? null, g.sums[c.b] ?? null) ?? 0])) } })),
    totals: { ...run.totals, sums: { ...run.totals.sums, ...Object.fromEntries(added.map(({ code: k, c }) => [k, combine(c.op, run.totals.sums[c.a] ?? null, run.totals.sums[c.b] ?? null) ?? 0])) } },
  };
  const known = new Set(out.columns.map((c) => c.code));
  const cells: CellColour[] = [];
  out.rows.forEach((r, row) => {
    const painted = new Set<string>();
    for (const rule of colours) {
      if (!known.has(rule.column) || painted.has(rule.column)) continue;
      const v = num(r[rule.column]);
      if (v === null) continue;
      const hit = rule.op === 'gt' ? v > rule.value : rule.op === 'gte' ? v >= rule.value : rule.op === 'lt' ? v < rule.value : rule.op === 'lte' ? v <= rule.value : v === rule.value;
      if (hit) { cells.push({ row, column: rule.column, colour: rule.colour }); painted.add(rule.column); }   // the first matching rule of a column wins
    }
  });
  return { ...out, cell_colours: cells };
}

/** Cell background of each colour (print safe, light). */
export const COLOUR_CSS: Record<(typeof COLOURS)[number], string> = { red: '#fde2e2', amber: '#fff1cc', green: '#dff5e1' };

/**
 * The canvas (R3): which columns the report shows, in which order and how wide. Applied last, after the join, the calculated columns and the colour rules, so any of those
 * columns can be placed. Rows keep every value (a row still opens its record); only `columns` changes, so the table, CSV, PDF, Word, Excel and picture show the same
 * placement. `available_columns` keeps the full list so the page can offer the ones left out. A code the report does not have is skipped, a repeated code counts once;
 * an empty result (no listed code exists) leaves the columns as they are.
 */
export function applyCanvas(run: ReportRun, canvas: CanvasItem[] = []): ReportRun {
  if (!canvas.length) return run;
  const byCode = new Map(run.columns.map((c) => [c.code, c]));
  const seen = new Set<string>();
  const chosen = canvas.flatMap((it) => {
    const c = byCode.get(it.code);
    if (!c || seen.has(it.code)) return [];
    seen.add(it.code);
    return [{ ...c, width: it.width }];
  });
  if (!chosen.length) return run;
  return { ...run, columns: chosen, available_columns: run.columns };
}

/** Column widths for the PDF and Word tables (pixels, 0 = automatic) and the Excel sheet (characters). */
export const WIDTH_PX: Record<'narrow' | 'normal' | 'wide', number> = { narrow: 60, normal: 0, wide: 220 };
export const WIDTH_CHARS: Record<'narrow' | 'normal' | 'wide', number> = { narrow: 8, normal: 16, wide: 36 };

/**
 * Sort the rows of a run by one column (0.15.1700). Numbers sort as numbers, everything else as text with the numeric collation of the locale, empty values
 * come last in both directions. The sort is stable and runs before the calculated columns and the colour rules, whose row numbers refer to the sorted rows.
 * Groups, totals and the chart are not affected: they do not depend on the row order. A column the report does not have is a validation error.
 */
export function sortRunRows<T extends { columns: { code: string; kind: string }[]; rows: Record<string, unknown>[] }>(run: T, by: string | undefined, dir: 'asc' | 'desc' | undefined): T | null {
  if (!by) return run;
  const col = run.columns.find((c) => c.code === by);
  if (!col) return null;
  const sign = dir === 'desc' ? -1 : 1;
  const empty = (v: unknown) => v === null || v === undefined || v === '';
  const idx = run.rows.map((r, i) => ({ r, i }));
  idx.sort((x, y) => {
    const a = x.r[by];
    const b = y.r[by];
    if (empty(a) && empty(b)) return x.i - y.i;
    if (empty(a)) return 1;
    if (empty(b)) return -1;
    const c = col.kind === 'number' ? Number(a) - Number(b) : String(a).localeCompare(String(b), 'en', { numeric: true });
    return c === 0 ? x.i - y.i : c * sign;
  });
  return { ...run, rows: idx.map((o) => o.r) };
}
