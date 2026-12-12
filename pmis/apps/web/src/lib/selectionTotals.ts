import { computeTotal, TOTAL_FNS, type TotalFn } from './columnTotals';
import { loadPref, savePref } from './localPref';

export type { TotalFn };
export { TOTAL_FNS };

/**
 * C3-4: the live status bar of a selection, the totals that travel with an export, and the PMO
 * register totals. One set of five functions (columnTotals) everywhere, so the bar, the grid
 * totals row, the exported file and the reports can never show two different figures for the
 * same rows. Two scopes, always named, never mixed:
 *  - local: computed here over the selected rows of the loaded page only;
 *  - server: computed by the server over the whole filtered set (the totals endpoint). That
 *    server figure is the decision reference for PMO; the local figure never feeds a dashboard
 *    or a scheduled pack.
 */

export interface TotalsColumn { code: string; label: string; type: string }
export interface ColumnTotals { code: string; label: string; type: string; fns: Partial<Record<TotalFn, number | null>>; filled: number }

/** A column a total can be taken of. `percentage` is accepted beside `number` (some registers carry it). */
export const isNumericType = (type: string): boolean => type === 'number' || type === 'percentage';

/**
 * The functions that mean something for a column type: a number takes all five; a date takes
 * count only here (its earliest/latest are dates, not figures, and an average date is nonsense);
 * every other type takes count only. An average of text is never shown.
 */
export function fnsForType(type: string): TotalFn[] {
  return isNumericType(type) ? [...TOTAL_FNS] : ['count'];
}

const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') { const n = Number(v); return Number.isFinite(n) ? n : null; }
  return null;
};
const filled = (v: unknown): boolean => v !== null && v !== undefined && v !== '';

/**
 * Totals of the selected rows, per column, for the functions the person chose to display.
 * Only the columns handed in are totalled: the caller passes the columns the catalogue lets
 * this reader see, so a column without a view right is never computed and never exported.
 */
export function selectionTotals(
  rows: readonly { data: Record<string, unknown> }[],
  columns: readonly TotalsColumn[],
  shown: readonly TotalFn[] = TOTAL_FNS,
): ColumnTotals[] {
  return columns.map((c) => {
    const allowed = fnsForType(c.type).filter((f) => shown.includes(f));
    const fns: Partial<Record<TotalFn, number | null>> = {};
    if (isNumericType(c.type)) {
      const values = rows.map((r) => num(r.data[c.code]));
      for (const f of allowed) fns[f] = computeTotal(values, f);
      return { code: c.code, label: c.label, type: c.type, fns, filled: values.filter((v) => v !== null).length };
    }
    const count = rows.filter((r) => filled(r.data[c.code])).length;
    if (allowed.includes('count')) fns.count = count;
    return { code: c.code, label: c.label, type: c.type, fns, filled: count };
  }).filter((c) => Object.keys(c.fns).length > 0);
}

/** The server totals answer (over the filtered set): one row per numeric column, all five functions. */
export interface ServerTotals {
  key: string;
  filtered: number;
  columns: { code: string; count: number; sum: number; avg: number | null; min: number | null; max: number | null }[];
}

/** One server figure, or undefined when the server did not total that column. */
export function serverFigure(server: ServerTotals | null | undefined, code: string, fn: TotalFn): number | null | undefined {
  const col = server?.columns.find((c) => c.code === code);
  return col ? col[fn] : undefined;
}

/** The PMO registers whose headline total the bar names, and the field codes that carry its value. */
export const PMO_TOTALS: Record<string, { kind: 'exposure' | 'benefits' | 'contracts'; fields: string[] }> = {
  risks: { kind: 'exposure', fields: ['exposure', 'risk_exposure', 'score'] },
  benefits: { kind: 'benefits', fields: ['benefit_value', 'value', 'amount', 'benefit'] },
  contracts: { kind: 'contracts', fields: ['contract_value', 'value', 'amount', 'total_value'] },
};
export const isPmoRegister = (key: string): boolean => key in PMO_TOTALS;

export interface PmoHeadline { kind: 'exposure' | 'benefits' | 'contracts'; code: string | null; sum: number; count: number; avg: number | null }

/**
 * The headline PMO total of the selected rows: total risk exposure, total benefits value or
 * total contracts value. Risk exposure is probability x impact when no stored exposure field
 * exists (the score is derived on read, never stored), so the bar totals the same stored
 * assessment numbers the server totals. Returns null for a register that is not a PMO one.
 */
export function pmoHeadline(
  registerKey: string,
  rows: readonly { data: Record<string, unknown> }[],
  columns: readonly TotalsColumn[],
): PmoHeadline | null {
  const spec = PMO_TOTALS[registerKey];
  if (!spec) return null;
  const code = spec.fields.find((f) => columns.some((c) => c.code === f && isNumericType(c.type))) ?? null;
  let values: (number | null)[];
  if (code) values = rows.map((r) => num(r.data[code]));
  else if (spec.kind === 'exposure') {
    values = rows.map((r) => { const p = num(r.data.probability), i = num(r.data.impact); return p === null || i === null ? null : p * i; });
  } else return { kind: spec.kind, code: null, sum: 0, count: 0, avg: null };
  return {
    kind: spec.kind, code,
    sum: computeTotal(values, 'sum') ?? 0,
    count: computeTotal(values, 'count') ?? 0,
    avg: computeTotal(values, 'avg'),
  };
}

/**
 * The totals block that travels with an export: a scope line first (the file declares what its
 * totals cover, so the figure is never read out of context), then one row per function, values
 * under their own columns. `lead` empty cells keep the block aligned with the exported columns
 * that come before the field columns (site, state, ...). Only permitted columns are passed in.
 */
export function exportTotalsBlock(
  rows: readonly { data: Record<string, unknown> }[],
  columns: readonly TotalsColumn[],
  labels: { scope: string; fn: (f: TotalFn) => string },
  lead = 0,
): (string | number | null)[][] {
  const totals = selectionTotals(rows, columns.filter((c) => isNumericType(c.type)));
  if (!totals.length) return [];
  const byCode = new Map(totals.map((t) => [t.code, t]));
  // The label sits in the lead area (or in its own first cell when there is none), so every
  // value stays under its own column.
  const row = (label: string, values: (number | null)[]): (string | number | null)[] =>
    lead > 0 ? [label, ...Array.from({ length: lead - 1 }, () => null), ...values] : [label, ...values];
  const block: (string | number | null)[][] = [row(labels.scope, columns.map(() => null))];
  for (const fn of TOTAL_FNS) block.push(row(labels.fn(fn), columns.map((c) => byCode.get(c.code)?.fns[fn] ?? null)));
  return block;
}

/** Which functions the status bar shows on this device (Settings: the totals_row switch gates the bar itself). */
const FNS_KEY = 'sham.statusbar.fns';
export function loadShownFns(): TotalFn[] {
  const raw = loadPref<unknown>(FNS_KEY, [...TOTAL_FNS]);
  const fns = Array.isArray(raw) ? TOTAL_FNS.filter((f) => raw.includes(f)) : [...TOTAL_FNS];
  return fns.length ? fns : [...TOTAL_FNS];
}
export function saveShownFns(fns: readonly TotalFn[]): void {
  savePref(FNS_KEY, TOTAL_FNS.filter((f) => fns.includes(f)));
}

/** Whether exports carry their totals block on this device. On by default where totals are on. */
const EXPORT_KEY = 'sham.export.totals';
export const loadExportTotals = (): boolean => loadPref<boolean>(EXPORT_KEY, true);
export const saveExportTotals = (on: boolean): void => savePref(EXPORT_KEY, on);
