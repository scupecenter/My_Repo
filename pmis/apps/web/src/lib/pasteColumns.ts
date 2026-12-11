/**
 * C5-16 (migration 10563): a pasted multi-column table (tab-separated, as Excel copies it) is reduced to
 * one column before the M5-8 parser sees it. The parser splits tabs into separate names, so without this
 * step a pasted row "Name, Role, Site" would stage the role and the site as names too.
 *
 * The first column is used by default and the notice names how many columns were found; the preview may
 * pick another column instead. Single-column rows pass through unchanged. A row with no value in the
 * chosen column is dropped and counted.
 */

export interface PasteColumns {
  /** The pasted text reduced to the chosen column, one value per line — feed this to parsePastedNames. */
  text: string;
  /** The most columns found on any one row (1 when nothing was multi-column). */
  columns: number;
  /** The column used (0-based). */
  column: number;
  /** True when any row carried more than one column. */
  multi: boolean;
  /** Rows that had no value in the chosen column. */
  dropped: number;
}

export function splitPastedColumns(text: string, column = 0): PasteColumns {
  const kept: string[] = [];
  let columns = 1;
  let dropped = 0;
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split('\t');
    if (cells.length > columns) columns = cells.length;
    const cell = cells[column];
    if (cell === undefined || !cell.trim()) { dropped += 1; continue; }
    kept.push(cell);
  }
  return { text: kept.join('\n'), columns, column, multi: columns > 1, dropped };
}

/** The first column of a pasted table, with how many columns were found. */
export function firstColumnNames(text: string): { text: string; columns: number } {
  const r = splitPastedColumns(text, 0);
  return { text: r.text, columns: r.columns };
}

/** One column of a pasted table, by index (0-based). */
export function columnNames(text: string, column: number): PasteColumns {
  return splitPastedColumns(text, column);
}
