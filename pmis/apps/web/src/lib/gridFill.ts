/**
 * C3-6: fill-down, fill-selection and cut planning for the register grid (pure: no React, no DOM).
 * The planner only decides the value of each cell; the caller writes them through the one-record PATCH path, so every
 * filled cell keeps its validation, version and audit row. A cell that cannot be written (read-only, locked, computed,
 * a required field cut to empty) is refused with a reason and counted, never written.
 *
 * Sequential fill: when the first two cells of a column form a step, the step continues down the column — numbers by
 * the numeric step, ISO dates by the day step. Anything else repeats the top value. A single value pasted on a range
 * fills the whole range with it (the Site Master rule, N-054).
 */

export type FillColumn = {
  /** The field type of the column ('number' | 'date' | ...); undefined for a column that is not a field. */
  type?: string;
  required?: boolean;
  readOnly?: boolean;
  locked?: boolean;
};

/** The value a cell of the plan carries: a string to write, or null to clear it (cut). */
export type FillCell = { r: number; c: number; value: string | null };
export type FillRefusal = { r: number; c: number; reason: 'not_editable' | 'missing_required' };
export type FillPlan = { cells: FillCell[]; refused: FillRefusal[] };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;

/** The step between two values, or null when they do not form a sequence. */
export function sequenceStep(a: string, b: string, type?: string): { step: number; unit: 'number' | 'day' } | null {
  if (type === 'number' || (type === undefined && a !== '' && b !== '')) {
    const na = Number(a.replace(/[,\s]/g, ''));
    const nb = Number(b.replace(/[,\s]/g, ''));
    if (Number.isFinite(na) && Number.isFinite(nb) && nb !== na) return { step: nb - na, unit: 'number' };
    return null;
  }
  if (type === 'date' && ISO_DATE.test(a) && ISO_DATE.test(b)) {
    const d = Date.parse(b) - Date.parse(a);
    if (d !== 0 && d % DAY === 0) return { step: d / DAY, unit: 'day' };
  }
  return null;
}

/** The next value of a sequence after `value`, or the top value again when there is no sequence. */
export function nextInSequence(value: string, step: { step: number; unit: 'number' | 'day' } | null, n: number): string {
  if (!step) return value;
  if (step.unit === 'number') {
    const base = Number(value.replace(/[,\s]/g, ''));
    return String(base + step.step * n);
  }
  const d = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + step.step * n);
  return d.toISOString().slice(0, 10);
}

/**
 * Fill the rectangle: every column takes its top-row value down (or its sequence, when the first two cells form one).
 * `values` is the rectangle's current text, row by row (top row first). The top row itself is never written.
 * `columns` holds the write rules per column index; a column without rules is treated as writable text.
 */
export function planFillDown(values: readonly (readonly string[])[], columns: readonly (FillColumn | undefined)[]): FillPlan {
  const cells: FillCell[] = [];
  const refused: FillRefusal[] = [];
  if (values.length < 2) return { cells, refused };
  const top = values[0]!;
  for (let c = 0; c < top.length; c++) {
    const col = columns[c];
    if (col?.readOnly || col?.locked) {
      for (let r = 1; r < values.length; r++) refused.push({ r, c, reason: 'not_editable' });
      continue;
    }
    const step = values.length > 1 ? sequenceStep(top[c] ?? '', values[1]![c] ?? '', col?.type) : null;
    for (let r = 1; r < values.length; r++) {
      const v = nextInSequence(top[c] ?? '', step, r);
      if (v === (values[r]![c] ?? '')) continue;
      cells.push({ r, c, value: v });
    }
  }
  return { cells, refused };
}

/** Fill the whole rectangle with the anchor cell's value (Ctrl+Enter). The anchor itself is never written. */
export function planFillSelection(values: readonly (readonly string[])[], columns: readonly (FillColumn | undefined)[]): FillPlan {
  const cells: FillCell[] = [];
  const refused: FillRefusal[] = [];
  if (values.length === 0) return { cells, refused };
  const top = values[0]![0] ?? '';
  for (let r = 0; r < values.length; r++) {
    for (let c = 0; c < (values[r]?.length ?? 0); c++) {
      if (r === 0 && c === 0) continue;
      const col = columns[c];
      if (col?.readOnly || col?.locked) { refused.push({ r, c, reason: 'not_editable' }); continue; }
      if (top === (values[r]![c] ?? '')) continue;
      cells.push({ r, c, value: top });
    }
  }
  return { cells, refused };
}

/** Cut the rectangle: copy it first (the caller does that), then clear every writable cell. A required field can never
 *  be cleared, and a read-only/locked/computed cell is never written; both are refused with a reason. */
export function planCut(values: readonly (readonly string[])[], columns: readonly (FillColumn | undefined)[]): FillPlan {
  const cells: FillCell[] = [];
  const refused: FillRefusal[] = [];
  for (let r = 0; r < values.length; r++) {
    for (let c = 0; c < (values[r]?.length ?? 0); c++) {
      const col = columns[c];
      if (col?.readOnly || col?.locked) { refused.push({ r, c, reason: 'not_editable' }); continue; }
      if (col?.required) { refused.push({ r, c, reason: 'missing_required' }); continue; }
      if ((values[r]![c] ?? '') === '') continue;
      cells.push({ r, c, value: null });
    }
  }
  return { cells, refused };
}
