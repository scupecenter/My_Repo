/** N-054: the clipboard text of a range of cells (tab between cells, a line per row), as Excel and Google Sheets write and read it. */

/** A cell as it goes on the clipboard: a value with a tab, a line break or a quote is wrapped in quotes, as spreadsheets do. */
function quote(v: string): string {
  return /[\t\r\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** The text of a range, row by row. */
export function toTsv(rows: string[][]): string {
  return rows.map((r) => r.map(quote).join('\t')).join('\n');
}

/** The cells of pasted text: rows split on line breaks, cells on tabs; quoted cells may hold tabs, line breaks and doubled quotes. One trailing line break (Excel adds it) is ignored. */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false, i = 0;
  const t = text.replace(/\r\n?/g, '\n');
  while (i < t.length) {
    const ch = t[i]!;
    if (q) {
      if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i += 2; continue; } q = false; i++; continue; }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === '') { q = true; i++; continue; }
    if (ch === '\t') { row.push(cell); cell = ''; i++; continue; }
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; continue; }
    cell += ch; i++;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

/** The selected rectangle of a grid: two corner cells, normalised so r0<=r1 and c0<=c1. */
export interface RangeRect { r0: number; r1: number; c0: number; c1: number }
export interface RangeSelection { a: { r: number; c: number }; b: { r: number; c: number } }

export function rangeRect(sel: RangeSelection | null): RangeRect | null {
  return sel
    ? { r0: Math.min(sel.a.r, sel.b.r), r1: Math.max(sel.a.r, sel.b.r), c0: Math.min(sel.a.c, sel.b.c), c1: Math.max(sel.a.c, sel.b.c) }
    : null;
}

export function inRangeRect(rect: RangeRect | null, r: number, c: number): boolean {
  return rect !== null && r >= rect.r0 && r <= rect.r1 && c >= rect.c0 && c <= rect.c1;
}

/** The clipboard text of the selected rectangle, reading each cell through cellText. */
export function copyRangeText(rect: RangeRect, cellText: (r: number, c: number) => string): string {
  const out: string[][] = [];
  for (let r = rect.r0; r <= rect.r1; r++) {
    const line: string[] = [];
    for (let c = rect.c0; c <= rect.c1; c++) line.push(cellText(r, c));
    out.push(line);
  }
  return toTsv(out);
}

export interface RangeWriteResult { done: number; skipped: number; rows: number; cols: number; single: boolean }

/**
 * Paste a parsed clipboard block at the rectangle's top-left cell through writeCell (the one-cell
 * save); one value pasted on a range fills the whole range. Cells outside the grid bounds are
 * passed over; a cell writeCell refuses is counted skipped, never written.
 */
export function pasteRangeCells(
  rect: RangeRect,
  grid: string[][],
  maxRows: number,
  maxCols: number,
  writeCell: (r: number, c: number, text: string) => boolean,
): RangeWriteResult {
  const single = grid.length === 1 && grid[0]!.length === 1;
  const rows = single ? rect.r1 - rect.r0 + 1 : grid.length;
  const cols = single ? rect.c1 - rect.c0 + 1 : Math.max(...grid.map((g) => g.length));
  let done = 0, skipped = 0;
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const r = rect.r0 + i, c = rect.c0 + j;
    if (r >= maxRows || c >= maxCols) continue;
    const text = single ? grid[0]![0]! : (grid[i]?.[j] ?? '');
    if (writeCell(r, c, text)) done++; else skipped++;
  }
  return { done, skipped, rows, cols, single };
}

/** Fill the rectangle's rows below the top row with the top cell of each column, through writeCell. */
export function fillDownRange(
  rect: RangeRect,
  cellText: (r: number, c: number) => string,
  writeCell: (r: number, c: number, text: string) => boolean,
): { done: number; skipped: number } {
  let done = 0, skipped = 0;
  for (let c = rect.c0; c <= rect.c1; c++) {
    const top = cellText(rect.r0, c);
    for (let r = rect.r0 + 1; r <= rect.r1; r++) {
      if (writeCell(r, c, top)) done++; else skipped++;
    }
  }
  return { done, skipped };
}
