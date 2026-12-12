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

/** G3-1: the cells of a rectangle (rows r0..r1, columns c0..c1, in reading order) — the target list writeCells walks. */
export function rectCells(r0: number, r1: number, c0: number, c1: number): Array<{ r: number; c: number }> {
  const out: Array<{ r: number; c: number }> = [];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push({ r, c });
  return out;
}
