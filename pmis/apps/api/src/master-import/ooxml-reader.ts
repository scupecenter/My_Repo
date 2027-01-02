import { colIndex, colLetter, type ExcelReadWorkbook } from '../excel/excel-engine';

export { colIndex, colLetter };

/**
 * The legacy Master import's view of a workbook, kept in its old shape. It is built ONLY from the
 * isolated reader's extraction (item 6): the guard, the prefixed-SpreadsheetML rewrite and the
 * parse all ran in that separate process, in legacy Master comparison mode — formulas are never
 * evaluated (a formula cell is reported as such, with the value the file cached for it, used only
 * to compare and never written), and the inert parts a real Master carries are tolerated. This
 * class never touches the uploaded bytes, so nothing is re-parsed in the API process.
 */

/** The size of a worksheet in the .xlsx format itself (rows 1 048 576, columns 16 384): the reader has no smaller limit. */
export const XLSX_MAX_ROW = 1_048_576;
export const XLSX_MAX_COL = 16_384;

export interface SheetCell {
  /** The value: a string, a number, a boolean, or an ISO date (yyyy-mm-dd) for a number in a date format. */
  v: string | number | boolean | null;
  /** The cell held a formula (v is its cached result). */
  f: boolean;
  /** The cell holds an error value (#N/A ...). */
  e?: boolean;
}

export interface SheetData {
  name: string;
  /** rows[rowNumber][columnLetter] */
  rows: Map<number, Map<string, SheetCell>>;
}

export class OoxmlWorkbook {
  readonly sheetNames: string[];
  private readonly read: ExcelReadWorkbook;
  private cache = new Map<string, SheetData | null>();

  /** `read` is the isolated reader's extraction of the workbook (legacy Master comparison mode). */
  constructor(read: ExcelReadWorkbook) {
    this.read = read;
    this.sheetNames = read.sheetNames;
  }

  /** The cells of one extracted sheet, rows 1 to maxRow, columns 1 to maxCol. Missing sheet: null. */
  sheet(name: string, maxRow = 1_048_576, maxCol = 16_384): SheetData | null { // the .xlsx format limits themselves
    if (!this.sheetNames.includes(name)) return null;
    const key = `${name}:${maxRow}:${maxCol}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    const found = this.read.sheets.find((s) => s.name === name);
    let out: SheetData | null;
    if (!found) {
      out = null;
    } else {
      const rows = new Map<number, Map<string, SheetCell>>();
      for (const [rn, cells] of found.rows) {
        if (rn > maxRow) continue;
        const mapped = new Map<string, SheetCell>();
        for (const [letter, cell] of cells) {
          if (colIndex(letter) > maxCol) continue;
          const v = cell.value instanceof Date ? new Date(Math.round(cell.value.getTime() / 86400000) * 86400000).toISOString().slice(0, 10) : cell.value;
          mapped.set(letter, cell.error ? { v, f: cell.formula === true, e: true } : { v, f: cell.formula === true });
        }
        if (mapped.size) rows.set(rn, mapped);
      }
      out = { name, rows };
    }
    this.cache.set(key, out);
    return out;
  }
}

const text = (c: SheetCell | undefined): string | null => (c && c.v !== null && c.v !== undefined && !c.e ? String(c.v).trim() || null : null);

/**
 * The header of each column of the Master sheet: the three header rows (group, sub-group, name) become "sub-group / name", or the sub-group (or the
 * group) alone when the column has no name, as master_columns stores them. A merged sub-group cell only fills its first column: it is carried to the right
 * until the next one.
 */
export function masterHeaders(sheet: SheetData, width = XLSX_MAX_COL): { col: string; header: string }[] {
  const r1 = sheet.rows.get(1) ?? new Map<string, SheetCell>();
  const r2 = sheet.rows.get(2) ?? new Map<string, SheetCell>();
  const r3 = sheet.rows.get(3) ?? new Map<string, SheetCell>();
  const out: { col: string; header: string }[] = [];
  let mid: string | null = null;
  for (let i = 1; i <= width; i++) {
    const L = colLetter(i);
    const top = text(r1.get(L));
    const m2 = text(r2.get(L));
    const name = text(r3.get(L));
    if (m2) mid = m2;
    else if (top) mid = null;
    const header = name ? (m2 ?? mid ? `${m2 ?? mid} / ${name}` : name) : m2 ?? top;
    if (header) out.push({ col: L, header });
  }
  return out;
}
