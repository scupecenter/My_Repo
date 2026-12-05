/** N-054: the clipboard text of a range of cells (tab between cells, a line per row), as Excel and Google Sheets write and read it. */

/** A cell as it goes on the clipboard: a value with a tab, a line break or a quote is wrapped in quotes, as spreadsheets do. */
function quote(v: string): string {
  return /[\t\r\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** A selected rectangle of a grid: row and column indexes, corners already ordered. */
export type CellRect = { r0: number; r1: number; c0: number; c1: number };

/** The cells of a rectangle of a grid, row by row, read through the screen's own display text of a cell. */
export function rectCells<R>(rows: R[], ncols: number, rect: CellRect, text: (r: number, c: number) => string): string[][] {
  const out: string[][] = [];
  for (let r = rect.r0; r <= Math.min(rect.r1, rows.length - 1); r++) {
    const line: string[] = [];
    for (let c = rect.c0; c <= Math.min(rect.c1, ncols - 1); c++) line.push(text(r, c));
    out.push(line);
  }
  return out;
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
