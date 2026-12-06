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
export const layoutShape = {
  calc: z.array(calcSchema).max(5).optional(),
  colours: z.array(colourSchema).max(10).optional(),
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
