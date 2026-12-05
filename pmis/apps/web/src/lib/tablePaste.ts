import type { WideInput } from '@/components/WideTable';

/**
 * E4: paste a range from a spreadsheet into the wide table, fill down, copy a selection. Pure helpers: the table draws the selection and the preview and
 * saves each accepted cell through its own `onSave` (rights, locks, version check and audit stay with the screen). A cell that cannot be edited, or whose
 * pasted text does not fit its editor, is shown in the preview with the reason and is never written.
 */
export interface Pos { r: number; c: number }
export interface Range { a: Pos; b: Pos }
/** `check` is the screen's own rule for the value (FR-16 hookup: the same register rules the form and the server apply); it returns the reason text, or null when the value passes. */
export interface PasteEdit { input: WideInput; initial: string; options?: { value: string; label: string }[]; check?: (value: string | number | boolean) => string | null }
export interface PasteItem { r: number; c: number; row: string; col: string; before: string; raw: string; value: string | number | boolean | null; ok: boolean; error?: 'read_only' | 'bad_number' | 'bad_date' | 'bad_list' | 'bad_boolean' | 'rule'; /** the screen's rule text when error is 'rule' */ reason?: string; same: boolean }

export const norm = (r: Range) => ({ r0: Math.min(r.a.r, r.b.r), r1: Math.max(r.a.r, r.b.r), c0: Math.min(r.a.c, r.b.c), c1: Math.max(r.a.c, r.b.c) });

/** Clipboard text (tab-separated columns, line-separated rows, as spreadsheets copy it) into a grid. Quoted cells with tabs or line breaks are kept whole. */
export function parseClipboard(text: string): string[][] {
  const out: string[][] = []; let row: string[] = []; let cur = ''; let q = false;
  const t = text.replace(/\r\n?/g, '\n');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"' && cur === '') q = true;
    else if (ch === '\t') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); out.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); out.push(row); }
  return out;
}

/** A grid as the text a spreadsheet pastes (cells with tab, quote or line break are quoted). */
export function toClipboard(grid: string[][]): string {
  return grid.map((r) => r.map((v) => (/[\t\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join('\t')).join('\n');
}

const YES = new Set(['true', 'yes', 'y', '1', 'نعم']);
const NO = new Set(['false', 'no', 'n', '0', 'لا']);

/** Checks one pasted text against the editor of its cell; the value is what `onSave` receives. */
export function checkCell(edit: PasteEdit | null | undefined, raw: string): Pick<PasteItem, 'value' | 'ok' | 'error'> {
  if (!edit) return { value: null, ok: false, error: 'read_only' };
  const v = raw.trim();
  switch (edit.input) {
    case 'number':
      if (v === '') return { value: '', ok: true };
      return Number.isFinite(Number(v.replace(/,/g, ''))) ? { value: Number(v.replace(/,/g, '')), ok: true } : { value: null, ok: false, error: 'bad_number' };
    case 'date': {
      if (v === '') return { value: '', ok: true };
      const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) ?? (() => { const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v); return m ? [m[0], m[3]!, m[2]!.padStart(2, '0'), m[1]!.padStart(2, '0')] : null; })();
      if (!iso) return { value: null, ok: false, error: 'bad_date' };
      const [, y, m, d] = iso; const dt = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
      return dt.getUTCFullYear() === Number(y) && dt.getUTCMonth() === Number(m) - 1 && dt.getUTCDate() === Number(d) ? { value: `${y}-${m}-${d}`, ok: true } : { value: null, ok: false, error: 'bad_date' };
    }
    case 'boolean': {
      const l = v.toLowerCase();
      return YES.has(l) ? { value: true, ok: true } : NO.has(l) ? { value: false, ok: true } : { value: null, ok: false, error: 'bad_boolean' };
    }
    case 'list': {
      if (v === '') return { value: '', ok: true };
      const l = v.toLowerCase();
      const o = (edit.options ?? []).find((x) => x.value.toLowerCase() === l) ?? (edit.options ?? []).find((x) => x.label.trim().toLowerCase() === l);
      return o ? { value: o.value, ok: true } : { value: null, ok: false, error: 'bad_list' };
    }
    default: return { value: raw, ok: true };
  }
}

/** The cells a paste would change: the grid starts at `at`; cells outside the table are dropped. `cellOf` gives the editor (or null) of a cell. */
export function planPaste(grid: string[][], at: Pos, rowCount: number, colCount: number, cellOf: (r: number, c: number) => { edit?: PasteEdit | null; row: string; col: string }): PasteItem[] {
  const items: PasteItem[] = [];
  grid.forEach((line, i) => line.forEach((raw, j) => {
    const r = at.r + i, c = at.c + j;
    if (r >= rowCount || c >= colCount) return;
    const x = cellOf(r, c); let res: ReturnType<typeof checkCell> & { reason?: string } = checkCell(x.edit, raw);
    if (res.ok && x.edit?.check && res.value !== '' && res.value !== null) { const why = x.edit.check(res.value); if (why) res = { value: null, ok: false, error: 'rule', reason: why }; }
    const before = x.edit?.initial ?? '';
    items.push({ r, c, row: x.row, col: x.col, before, raw, ...res, same: res.ok && String(res.value) === before });
  }));
  return items;
}

/** Fill down: the first cell of the selection is repeated through the rest of its column(s). */
export function planFillDown(range: Range, rawOf: (r: number, c: number) => string, rowCount: number, colCount: number, cellOf: (r: number, c: number) => { edit?: PasteEdit | null; row: string; col: string }): PasteItem[] {
  const n = norm(range); const grid: string[][] = [];
  for (let r = n.r0; r <= n.r1; r++) grid.push(Array.from({ length: n.c1 - n.c0 + 1 }, (_, j) => rawOf(n.r0, n.c0 + j)));
  return planPaste(grid.slice(1), { r: n.r0 + 1, c: n.c0 }, rowCount, colCount, cellOf);
}

/** The items a person confirms: changed cells that passed their check. */
export const applicable = (items: PasteItem[]) => items.filter((x) => x.ok && !x.same);
