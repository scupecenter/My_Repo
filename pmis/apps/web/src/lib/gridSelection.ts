/**
 * C3-6: the register grid's selection model (the Site Master grid's N-054 range model, ported to register records).
 * A selection is an anchor cell plus a focus cell; the rectangle between them is the range. Everything here is pure
 * (no React, no DOM) so the list view can reuse it later (C3-2/C3-3): the grid only renders the rectangle and calls
 * these helpers. The selection covers the rows loaded in the grid only — never rows the server has not sent.
 */

export type CellPos = { r: number; c: number };
export type CellRect = { r0: number; r1: number; c0: number; c1: number };

/** The rectangle of an anchor and a focus cell, in order. */
export function rectOf(a: CellPos, b: CellPos): CellRect {
  return { r0: Math.min(a.r, b.r), r1: Math.max(a.r, b.r), c0: Math.min(a.c, b.c), c1: Math.max(a.c, b.c) };
}

/** Every cell of the rectangle, row by row. */
export function cellsInRect(rect: CellRect): CellPos[] {
  const out: CellPos[] = [];
  for (let r = rect.r0; r <= rect.r1; r++) for (let c = rect.c0; c <= rect.c1; c++) out.push({ r, c });
  return out;
}

/** Is the cell inside the rectangle (null rect = no selection)? */
export function inRect(rect: CellRect | null, r: number, c: number): boolean {
  return rect !== null && r >= rect.r0 && r <= rect.r1 && c >= rect.c0 && c <= rect.c1;
}

/** Move the focus one step for an arrow key, clamped to the loaded rows and columns. In RTL the visual left/right are
 *  swapped, so ArrowLeft moves to the next column and ArrowRight to the previous one; the logical order never changes. */
export function moveFocus(pos: CellPos, key: string, rows: number, cols: number, rtl: boolean): CellPos {
  const left = rtl ? 1 : -1;
  const right = rtl ? -1 : 1;
  const clamp = (p: CellPos): CellPos => ({ r: Math.max(0, Math.min(rows - 1, p.r)), c: Math.max(0, Math.min(cols - 1, p.c)) });
  switch (key) {
    case 'ArrowUp': return clamp({ r: pos.r - 1, c: pos.c });
    case 'ArrowDown': return clamp({ r: pos.r + 1, c: pos.c });
    case 'ArrowLeft': return clamp({ r: pos.r, c: pos.c + left });
    case 'ArrowRight': return clamp({ r: pos.r, c: pos.c + right });
    case 'Home': return { r: pos.r, c: 0 };
    case 'End': return { r: pos.r, c: Math.max(0, cols - 1) };
    default: return pos;
  }
}

/** A number read from a cell (grouping separators allowed), or null when the text is not a number. */
export function cellNumber(text: string): number | null {
  if (text.trim() === '') return null;
  const n = Number(text.replace(/[,\s٬]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** The selection's summary for the status bar: cells, how many hold numbers, and their sum. */
export function selectionSummary(values: readonly (readonly string[])[]): { cells: number; numbers: number; sum: number } {
  let cells = 0, numbers = 0, sum = 0;
  for (const row of values) for (const v of row) {
    cells++;
    const n = cellNumber(v);
    if (n !== null) { numbers++; sum += n; }
  }
  return { cells, numbers, sum };
}

/** The clipboard text of a cell: the stored value, as Excel would show it. Unsupported types (user, file, child list, links)
 *  copy as an empty cell — they are never written by a paste, so they must not round-trip as text either. */
export function gridCellText(fieldType: string | undefined, value: unknown): string {
  if (value === null || value === undefined) return '';
  switch (fieldType) {
    case 'number': return typeof value === 'number' ? String(value) : String(value).replace(/[,\s]/g, '');
    case 'date': return typeof value === 'string' ? value.slice(0, 10) : String(value);
    case 'yes_no': return value === true || value === 'yes' ? 'yes' : value === false || value === 'no' ? 'no' : String(value);
    case 'text': case 'list': case 'multi_list': return Array.isArray(value) ? value.join(', ') : String(value);
    default: return '';
  }
}
