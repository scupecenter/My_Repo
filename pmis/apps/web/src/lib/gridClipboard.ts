/** R2-14: spreadsheet text for the grid. Excel and Sheets copy cells as tab-separated columns and newline-separated rows. */

/** The cells of pasted text: rows by columns. One trailing line break (every spreadsheet adds it) is dropped; a quoted cell may hold tabs and line breaks. */
export function parseClipboard(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/\r\n?/g, '\n');
  for (let i = 0; i < src.length; i++) {
    const c = src[i] as string;
    if (quoted) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

/** The text of cells for the clipboard: a cell with a tab, a line break or a quote is quoted, the way spreadsheets read it back. */
export function formatClipboard(cells: string[][]): string {
  const one = (s: string) => (/[\t\n\r"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return cells.map((r) => r.map(one).join('\t')).join('\n');
}

/**
 * Where pasted cells land: the pasted block starts at the top-left cell of the selection. One pasted value over a larger selection fills the whole selection.
 * Returns the target positions (row and column offsets from the selection's top-left) with their text, never more than `max`.
 */
export function pastePlan(block: string[][], selRows: number, selCols: number, max = 500): { dr: number; dc: number; text: string }[] {
  const out: { dr: number; dc: number; text: string }[] = [];
  const single = block.length === 1 && block[0]?.length === 1;
  const h = single ? selRows : block.length;
  const w = single ? selCols : Math.max(0, ...block.map((r) => r.length));
  for (let dr = 0; dr < h; dr++) {
    for (let dc = 0; dc < w; dc++) {
      const text = single ? (block[0]?.[0] as string) : block[dr]?.[dc];
      if (text === undefined) continue;
      if (out.length >= max) return out;
      out.push({ dr, dc, text });
    }
  }
  return out;
}
